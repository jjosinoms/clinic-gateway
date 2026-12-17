import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import swaggerUi from "swagger-ui-express";
import { z, ZodError } from "zod";
import {
  hashPassword,
  issueTokenPair,
  revokeRefreshToken,
  rotateRefreshToken,
  verifyAccessToken,
  verifyPasswordTimingSafe,
  type AccessClaims,
} from "./auth";
import type { Config } from "./config";
import { badRequest, conflict, forbidden, HttpError, notFound, unauthorized } from "./errors";
import type { Logger } from "./logger";
import { openApiSpec } from "./openapi";
import { createRateLimiter } from "./rate-limit";
import type { PageParams, Role, Store, User } from "./types";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AccessClaims;
      requestId?: string;
    }
  }
}

const pageSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(120).optional(),
});

const loginSchema = z.object({
  tenantSlug: z.string().trim().min(1).max(80),
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(200),
});

const refreshSchema = z.object({ refreshToken: z.string().min(10).max(500) });

const createUserSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  password: z.string().min(10).max(200),
  role: z.enum(["admin", "professional", "reception"]),
});

const patientSchema = z.object({
  name: z.string().trim().min(2).max(160),
  email: z.string().trim().email().max(254).nullable().optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  birthDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "birthDate deve ser YYYY-MM-DD")
    .nullable()
    .optional(),
  notes: z.string().max(2000).nullable().optional(),
});

const professionalSchema = z.object({
  name: z.string().trim().min(2).max(160),
  specialty: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254).nullable().optional(),
  active: z.boolean().optional(),
});

const appointmentSchema = z
  .object({
    patientId: z.string().uuid(),
    professionalId: z.string().uuid(),
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime(),
    status: z.enum(["scheduled", "confirmed", "cancelled", "completed"]).optional(),
    reason: z.string().max(500).nullable().optional(),
  })
  .refine((v) => new Date(v.endsAt) > new Date(v.startsAt), {
    message: "endsAt deve ser depois de startsAt",
  });

const appointmentPatchSchema = z
  .object({
    startsAt: z.string().datetime().optional(),
    endsAt: z.string().datetime().optional(),
    status: z.enum(["scheduled", "confirmed", "cancelled", "completed"]).optional(),
    reason: z.string().max(500).nullable().optional(),
  })
  .refine(
    (v) => !v.startsAt || !v.endsAt || new Date(v.endsAt) > new Date(v.startsAt),
    { message: "endsAt deve ser depois de startsAt" },
  );

function publicUser(user: User) {
  return {
    id: user.id,
    tenantId: user.tenantId,
    name: user.name,
    email: user.email,
    role: user.role,
    active: user.active,
    createdAt: user.createdAt,
  };
}

export interface AppDeps {
  config: Config;
  store: Store;
  logger: Logger;
}

export function createApp({ config, store, logger }: AppDeps) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(helmet());
  app.use(cors({ origin: config.corsOrigin, credentials: false }));
  app.use(express.json({ limit: "100kb" }));

  app.use((req, res, next) => {
    req.requestId = Math.random().toString(36).slice(2, 10);
    const started = Date.now();
    res.on("finish", () => {
      logger.info(
        {
          requestId: req.requestId,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: Date.now() - started,
          tenantId: req.auth?.tenantId,
          userId: req.auth?.sub,
        },
        "request",
      );
    });
    next();
  });

  const generalLimit = createRateLimiter(
    { windowMs: 60_000, max: 300, keyPrefix: "rl:general" },
    config.redisUrl,
  );
  const authLimit = createRateLimiter(
    { windowMs: 15 * 60_000, max: 30, keyPrefix: "rl:auth" },
    config.redisUrl,
  );
  app.use(generalLimit);

  async function audit(
    auth: AccessClaims | undefined,
    tenantId: string,
    action: string,
    entity: string,
    entityId: string | null,
    metadata: Record<string, unknown> = {},
  ) {
    try {
      await store.createAuditLog({
        tenantId,
        userId: auth?.sub ?? null,
        action,
        entity,
        entityId,
        metadata,
      });
    } catch (err) {
      logger.error({ err }, "falha ao gravar log de auditoria");
    }
  }

  function requireAuth(req: Request, _res: Response, next: NextFunction) {
    const header = req.header("authorization") ?? "";
    const [scheme, token] = header.split(" ");
    if (scheme !== "Bearer" || !token) return next(unauthorized());
    try {
      req.auth = verifyAccessToken(config, token);
      return next();
    } catch (err) {
      return next(err);
    }
  }

  function requireRole(...roles: Role[]) {
    return (req: Request, _res: Response, next: NextFunction) => {
      if (!req.auth) return next(unauthorized());
      if (!roles.includes(req.auth.role)) return next(forbidden());
      return next();
    };
  }

  // O tenantId vem EXCLUSIVAMENTE do token. Qualquer tenantId enviado pelo
  // cliente (body/query) é ignorado — os schemas Zod descartam campos extras.
  function tenantOf(req: Request): string {
    if (!req.auth) throw unauthorized();
    return req.auth.tenantId;
  }

  const wrap =
    (fn: (req: Request, res: Response) => Promise<unknown>) =>
    (req: Request, res: Response, next: NextFunction) => {
      fn(req, res).catch(next);
    };

  const api = express.Router();

  // ---- health ----
  api.get("/health/live", (_req, res) => {
    res.json({ status: "ok" });
  });
  api.get(
    "/health/ready",
    wrap(async (_req, res) => {
      const ok = await store.ping();
      res.status(ok ? 200 : 503).json({ status: ok ? "ready" : "not_ready", database: ok });
    }),
  );

  // ---- auth ----
  api.post(
    "/auth/login",
    authLimit,
    wrap(async (req, res) => {
      const body = loginSchema.parse(req.body);
      const tenant = await store.getTenantBySlug(body.tenantSlug);
      const user = tenant ? await store.getUserByEmail(tenant.id, body.email) : null;
      const passwordOk = await verifyPasswordTimingSafe(
        body.password,
        user?.passwordHash ?? null,
      );
      if (!tenant || !user || !user.active || !passwordOk) {
        if (tenant) {
          await audit(undefined, tenant.id, "auth.login_failed", "user", user?.id ?? null, {
            email: body.email,
          });
        }
        throw unauthorized("Credenciais inválidas");
      }
      const pair = await issueTokenPair(config, store, user);
      await audit(
        { sub: user.id, tenantId: tenant.id, role: user.role, email: user.email },
        tenant.id,
        "auth.login",
        "user",
        user.id,
      );
      res.json({ ...pair, tokenType: "Bearer", user: publicUser(user) });
    }),
  );

  api.post(
    "/auth/refresh",
    authLimit,
    wrap(async (req, res) => {
      const body = refreshSchema.parse(req.body);
      const pair = await rotateRefreshToken(config, store, body.refreshToken);
      res.json({ ...pair, tokenType: "Bearer" });
    }),
  );

  api.post(
    "/auth/logout",
    wrap(async (req, res) => {
      const body = refreshSchema.parse(req.body);
      await revokeRefreshToken(store, body.refreshToken);
      res.status(204).send();
    }),
  );

  api.get(
    "/auth/me",
    requireAuth,
    wrap(async (req, res) => {
      const user = await store.getUserById(tenantOf(req), req.auth!.sub);
      if (!user) throw unauthorized();
      const tenant = await store.getTenantById(user.tenantId);
      res.json({ user: publicUser(user), tenant });
    }),
  );

  // ---- users (admin) ----
  api.get(
    "/users",
    requireAuth,
    requireRole("admin"),
    wrap(async (req, res) => {
      const params: PageParams = pageSchema.parse(req.query);
      const page = await store.listUsers(tenantOf(req), params);
      res.json({ ...page, items: page.items.map(publicUser) });
    }),
  );

  api.post(
    "/users",
    requireAuth,
    requireRole("admin"),
    wrap(async (req, res) => {
      const body = createUserSchema.parse(req.body);
      const tenantId = tenantOf(req);
      const existing = await store.getUserByEmail(tenantId, body.email);
      if (existing) throw conflict("Já existe usuário com este e-mail neste tenant");
      const user = await store.createUser({
        tenantId,
        name: body.name,
        email: body.email,
        passwordHash: await hashPassword(body.password),
        role: body.role,
        active: true,
      });
      await audit(req.auth, tenantId, "user.created", "user", user.id, { role: user.role });
      res.status(201).json(publicUser(user));
    }),
  );

  // ---- patients ----
  api.get(
    "/patients",
    requireAuth,
    wrap(async (req, res) => {
      const params: PageParams = pageSchema.parse(req.query);
      res.json(await store.listPatients(tenantOf(req), params));
    }),
  );
  api.post(
    "/patients",
    requireAuth,
    requireRole("admin", "reception", "professional"),
    wrap(async (req, res) => {
      const body = patientSchema.parse(req.body);
      const patient = await store.createPatient({
        tenantId: tenantOf(req),
        name: body.name,
        email: body.email ?? null,
        phone: body.phone ?? null,
        birthDate: body.birthDate ?? null,
        notes: body.notes ?? null,
      });
      await audit(req.auth, patient.tenantId, "patient.created", "patient", patient.id);
      res.status(201).json(patient);
    }),
  );
  api.get(
    "/patients/:id",
    requireAuth,
    wrap(async (req, res) => {
      const patient = await store.getPatient(tenantOf(req), req.params.id);
      if (!patient) throw notFound("Paciente não encontrado");
      res.json(patient);
    }),
  );
  api.patch(
    "/patients/:id",
    requireAuth,
    requireRole("admin", "reception"),
    wrap(async (req, res) => {
      const body = patientSchema.partial().parse(req.body);
      const patient = await store.updatePatient(tenantOf(req), req.params.id, body);
      if (!patient) throw notFound("Paciente não encontrado");
      await audit(req.auth, patient.tenantId, "patient.updated", "patient", patient.id);
      res.json(patient);
    }),
  );
  api.delete(
    "/patients/:id",
    requireAuth,
    requireRole("admin"),
    wrap(async (req, res) => {
      const tenantId = tenantOf(req);
      const removed = await store.deletePatient(tenantId, req.params.id);
      if (!removed) throw notFound("Paciente não encontrado");
      await audit(req.auth, tenantId, "patient.deleted", "patient", req.params.id);
      res.status(204).send();
    }),
  );

  // ---- professionals ----
  api.get(
    "/professionals",
    requireAuth,
    wrap(async (req, res) => {
      const params: PageParams = pageSchema.parse(req.query);
      res.json(await store.listProfessionals(tenantOf(req), params));
    }),
  );
  api.post(
    "/professionals",
    requireAuth,
    requireRole("admin"),
    wrap(async (req, res) => {
      const body = professionalSchema.parse(req.body);
      const professional = await store.createProfessional({
        tenantId: tenantOf(req),
        name: body.name,
        specialty: body.specialty,
        email: body.email ?? null,
        active: body.active ?? true,
      });
      await audit(
        req.auth,
        professional.tenantId,
        "professional.created",
        "professional",
        professional.id,
      );
      res.status(201).json(professional);
    }),
  );
  api.get(
    "/professionals/:id",
    requireAuth,
    wrap(async (req, res) => {
      const professional = await store.getProfessional(tenantOf(req), req.params.id);
      if (!professional) throw notFound("Profissional não encontrado");
      res.json(professional);
    }),
  );
  api.patch(
    "/professionals/:id",
    requireAuth,
    requireRole("admin"),
    wrap(async (req, res) => {
      const body = professionalSchema.partial().parse(req.body);
      const professional = await store.updateProfessional(tenantOf(req), req.params.id, body);
      if (!professional) throw notFound("Profissional não encontrado");
      await audit(
        req.auth,
        professional.tenantId,
        "professional.updated",
        "professional",
        professional.id,
      );
      res.json(professional);
    }),
  );
  api.delete(
    "/professionals/:id",
    requireAuth,
    requireRole("admin"),
    wrap(async (req, res) => {
      const tenantId = tenantOf(req);
      const removed = await store.deleteProfessional(tenantId, req.params.id);
      if (!removed) throw notFound("Profissional não encontrado");
      await audit(req.auth, tenantId, "professional.deleted", "professional", req.params.id);
      res.status(204).send();
    }),
  );

  // ---- appointments ----
  api.get(
    "/appointments",
    requireAuth,
    wrap(async (req, res) => {
      const params: PageParams = pageSchema.parse(req.query);
      res.json(await store.listAppointments(tenantOf(req), params));
    }),
  );
  api.post(
    "/appointments",
    requireAuth,
    requireRole("admin", "reception", "professional"),
    wrap(async (req, res) => {
      const body = appointmentSchema.parse(req.body);
      const tenantId = tenantOf(req);
      // Paciente e profissional precisam pertencer ao MESMO tenant da sessão.
      const patient = await store.getPatient(tenantId, body.patientId);
      if (!patient) throw notFound("Paciente não encontrado");
      const professional = await store.getProfessional(tenantId, body.professionalId);
      if (!professional) throw notFound("Profissional não encontrado");
      const startsAt = new Date(body.startsAt);
      const endsAt = new Date(body.endsAt);
      const overlap = await store.findOverlappingAppointment(
        tenantId,
        body.professionalId,
        startsAt,
        endsAt,
      );
      if (overlap && body.status !== "cancelled") {
        throw conflict("Profissional já tem agendamento neste horário");
      }
      const appointment = await store.createAppointment({
        tenantId,
        patientId: body.patientId,
        professionalId: body.professionalId,
        startsAt,
        endsAt,
        status: body.status ?? "scheduled",
        reason: body.reason ?? null,
      });
      await audit(req.auth, tenantId, "appointment.created", "appointment", appointment.id);
      res.status(201).json(appointment);
    }),
  );
  api.get(
    "/appointments/:id",
    requireAuth,
    wrap(async (req, res) => {
      const appointment = await store.getAppointment(tenantOf(req), req.params.id);
      if (!appointment) throw notFound("Agendamento não encontrado");
      res.json(appointment);
    }),
  );
  api.patch(
    "/appointments/:id",
    requireAuth,
    requireRole("admin", "reception", "professional"),
    wrap(async (req, res) => {
      const body = appointmentPatchSchema.parse(req.body);
      const tenantId = tenantOf(req);
      const current = await store.getAppointment(tenantId, req.params.id);
      if (!current) throw notFound("Agendamento não encontrado");
      const startsAt = body.startsAt ? new Date(body.startsAt) : current.startsAt;
      const endsAt = body.endsAt ? new Date(body.endsAt) : current.endsAt;
      if (endsAt <= startsAt) throw badRequest("endsAt deve ser depois de startsAt");
      const status = body.status ?? current.status;
      if (status !== "cancelled") {
        const overlap = await store.findOverlappingAppointment(
          tenantId,
          current.professionalId,
          startsAt,
          endsAt,
          current.id,
        );
        if (overlap) throw conflict("Profissional já tem agendamento neste horário");
      }
      const appointment = await store.updateAppointment(tenantId, req.params.id, {
        startsAt,
        endsAt,
        status,
        reason: body.reason === undefined ? current.reason : body.reason,
      });
      await audit(req.auth, tenantId, "appointment.updated", "appointment", req.params.id);
      res.json(appointment);
    }),
  );
  api.delete(
    "/appointments/:id",
    requireAuth,
    requireRole("admin", "reception"),
    wrap(async (req, res) => {
      const tenantId = tenantOf(req);
      const removed = await store.deleteAppointment(tenantId, req.params.id);
      if (!removed) throw notFound("Agendamento não encontrado");
      await audit(req.auth, tenantId, "appointment.deleted", "appointment", req.params.id);
      res.status(204).send();
    }),
  );

  // ---- audit logs (admin) ----
  api.get(
    "/audit-logs",
    requireAuth,
    requireRole("admin"),
    wrap(async (req, res) => {
      const params: PageParams = pageSchema.parse(req.query);
      res.json(await store.listAuditLogs(tenantOf(req), params));
    }),
  );

  app.use("/api/v1", api);
  app.get("/openapi.json", (_req, res) => res.json(openApiSpec));
  app.use("/docs", swaggerUi.serve, swaggerUi.setup(openApiSpec));

  app.use((_req, _res, next) => next(notFound("Rota não encontrada")));

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      return res.status(400).json({
        error: {
          code: "validation_error",
          message: "Dados inválidos",
          details: err.flatten().fieldErrors,
        },
      });
    }
    if (err instanceof HttpError) {
      return res.status(err.status).json({
        error: { code: err.code, message: err.message },
      });
    }
    if (err instanceof SyntaxError && "body" in err) {
      return res.status(400).json({
        error: { code: "invalid_json", message: "JSON inválido" },
      });
    }
    logger.error({ err, requestId: req.requestId }, "erro interno");
    return res.status(500).json({
      error: { code: "internal_error", message: "Erro interno do servidor" },
    });
  });

  return app;
}
