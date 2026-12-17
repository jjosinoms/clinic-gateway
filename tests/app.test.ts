import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { hashPassword } from "../src/auth";
import type { Config } from "../src/config";
import { createLogger } from "../src/logger";
import { MemoryStore } from "../src/memory-store";
import type { Tenant } from "../src/types";

const config: Config = {
  nodeEnv: "test",
  port: 0,
  databaseUrl: null,
  redisUrl: null,
  jwtSecret: "test-secret-with-at-least-32-characters!!",
  jwtAccessTtlSeconds: 900,
  refreshTtlDays: 7,
  corsOrigin: "http://localhost:8080",
  logLevel: "silent",
};

const PASSWORD = "SenhaForte@123";

let store: MemoryStore;
let app: ReturnType<typeof createApp>;
let tenantA: Tenant;
let tenantB: Tenant;

async function makeUser(tenant: Tenant, email: string, role: "admin" | "professional" | "reception") {
  return store.createUser({
    tenantId: tenant.id,
    name: email,
    email,
    passwordHash: await hashPassword(PASSWORD),
    role,
    active: true,
  });
}

async function login(slug: string, email: string) {
  const res = await request(app)
    .post("/api/v1/auth/login")
    .send({ tenantSlug: slug, email, password: PASSWORD });
  expect(res.status).toBe(200);
  return res.body as { accessToken: string; refreshToken: string };
}

beforeAll(async () => {
  store = new MemoryStore();
  app = createApp({ config, store, logger: createLogger("silent") });
  tenantA = await store.createTenant("Clínica A", "clinica-a");
  tenantB = await store.createTenant("Clínica B", "clinica-b");
  await makeUser(tenantA, "admin@a.local", "admin");
  await makeUser(tenantA, "recepcao@a.local", "reception");
  await makeUser(tenantB, "admin@b.local", "admin");
});

describe("health", () => {
  it("liveness e readiness respondem", async () => {
    await request(app).get("/api/v1/health/live").expect(200);
    const ready = await request(app).get("/api/v1/health/ready").expect(200);
    expect(ready.body.status).toBe("ready");
  });

  it("expõe OpenAPI", async () => {
    const res = await request(app).get("/openapi.json").expect(200);
    expect(res.body.openapi).toBe("3.0.3");
    expect(res.body.paths["/patients"]).toBeDefined();
  });
});

describe("autenticação", () => {
  it("login válido emite access + refresh", async () => {
    const tokens = await login("clinica-a", "admin@a.local");
    expect(tokens.accessToken).toBeTruthy();
    expect(tokens.refreshToken).toBeTruthy();
  });

  it("senha errada e tenant errado retornam 401 genérico", async () => {
    await request(app)
      .post("/api/v1/auth/login")
      .send({ tenantSlug: "clinica-a", email: "admin@a.local", password: "errada" })
      .expect(401);
    await request(app)
      .post("/api/v1/auth/login")
      .send({ tenantSlug: "clinica-b", email: "admin@a.local", password: PASSWORD })
      .expect(401);
  });

  it("rota protegida sem token retorna 401", async () => {
    await request(app).get("/api/v1/patients").expect(401);
  });

  it("refresh rotaciona e reuso revoga a família", async () => {
    const first = await login("clinica-a", "admin@a.local");
    const rotated = await request(app)
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: first.refreshToken })
      .expect(200);
    expect(rotated.body.refreshToken).not.toBe(first.refreshToken);

    // Reusar o token antigo = sinal de roubo: revoga toda a família.
    await request(app)
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: first.refreshToken })
      .expect(401);
    await request(app)
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: rotated.body.refreshToken })
      .expect(401);
  });

  it("logout revoga o refresh token", async () => {
    const tokens = await login("clinica-a", "admin@a.local");
    await request(app)
      .post("/api/v1/auth/logout")
      .send({ refreshToken: tokens.refreshToken })
      .expect(204);
    await request(app)
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: tokens.refreshToken })
      .expect(401);
  });
});

describe("isolamento multi-tenant", () => {
  it("tenant B não lê, edita nem exclui paciente do tenant A", async () => {
    const a = await login("clinica-a", "admin@a.local");
    const b = await login("clinica-b", "admin@b.local");

    const created = await request(app)
      .post("/api/v1/patients")
      .set("Authorization", `Bearer ${a.accessToken}`)
      .send({ name: "Paciente da Clínica A", email: "paciente@exemplo.local" })
      .expect(201);
    const patientId = created.body.id as string;
    expect(created.body.tenantId).toBe(tenantA.id);

    // Leitura cruzada: 404 (não vaza nem a existência do registro).
    await request(app)
      .get(`/api/v1/patients/${patientId}`)
      .set("Authorization", `Bearer ${b.accessToken}`)
      .expect(404);
    await request(app)
      .patch(`/api/v1/patients/${patientId}`)
      .set("Authorization", `Bearer ${b.accessToken}`)
      .send({ name: "Invadido" })
      .expect(404);
    await request(app)
      .delete(`/api/v1/patients/${patientId}`)
      .set("Authorization", `Bearer ${b.accessToken}`)
      .expect(404);

    // Listagem do tenant B não contém o paciente do tenant A.
    const listB = await request(app)
      .get("/api/v1/patients")
      .set("Authorization", `Bearer ${b.accessToken}`)
      .expect(200);
    expect(listB.body.items.map((p: { id: string }) => p.id)).not.toContain(patientId);

    // Registro continua intacto no tenant A.
    const fetched = await request(app)
      .get(`/api/v1/patients/${patientId}`)
      .set("Authorization", `Bearer ${a.accessToken}`)
      .expect(200);
    expect(fetched.body.name).toBe("Paciente da Clínica A");
  });

  it("tenantId enviado pelo cliente é ignorado", async () => {
    const a = await login("clinica-a", "admin@a.local");
    const created = await request(app)
      .post("/api/v1/patients")
      .set("Authorization", `Bearer ${a.accessToken}`)
      .send({ name: "Tentativa de injeção", tenantId: tenantB.id })
      .expect(201);
    expect(created.body.tenantId).toBe(tenantA.id);
  });

  it("agendamento não aceita paciente/profissional de outro tenant", async () => {
    const a = await login("clinica-a", "admin@a.local");
    const b = await login("clinica-b", "admin@b.local");

    const patientB = await request(app)
      .post("/api/v1/patients")
      .set("Authorization", `Bearer ${b.accessToken}`)
      .send({ name: "Paciente B" })
      .expect(201);
    const professionalA = await request(app)
      .post("/api/v1/professionals")
      .set("Authorization", `Bearer ${a.accessToken}`)
      .send({ name: "Dra. A", specialty: "Clínica geral" })
      .expect(201);

    await request(app)
      .post("/api/v1/appointments")
      .set("Authorization", `Bearer ${a.accessToken}`)
      .send({
        patientId: patientB.body.id,
        professionalId: professionalA.body.id,
        startsAt: "2027-01-10T09:00:00.000Z",
        endsAt: "2027-01-10T09:45:00.000Z",
      })
      .expect(404);
  });
});

describe("RBAC", () => {
  it("recepção não cria profissional, não lista usuários nem auditoria", async () => {
    const reception = await login("clinica-a", "recepcao@a.local");
    await request(app)
      .post("/api/v1/professionals")
      .set("Authorization", `Bearer ${reception.accessToken}`)
      .send({ name: "Dr. X", specialty: "Y" })
      .expect(403);
    await request(app)
      .get("/api/v1/users")
      .set("Authorization", `Bearer ${reception.accessToken}`)
      .expect(403);
    await request(app)
      .get("/api/v1/audit-logs")
      .set("Authorization", `Bearer ${reception.accessToken}`)
      .expect(403);
  });

  it("admin cria usuário e e-mail duplicado no tenant retorna 409", async () => {
    const a = await login("clinica-a", "admin@a.local");
    await request(app)
      .post("/api/v1/users")
      .set("Authorization", `Bearer ${a.accessToken}`)
      .send({
        name: "Novo Profissional",
        email: "novo@a.local",
        password: "OutraSenha@123",
        role: "professional",
      })
      .expect(201);
    await request(app)
      .post("/api/v1/users")
      .set("Authorization", `Bearer ${a.accessToken}`)
      .send({
        name: "Duplicado",
        email: "novo@a.local",
        password: "OutraSenha@123",
        role: "reception",
      })
      .expect(409);
  });
});

describe("agendamentos, paginação, validação e auditoria", () => {
  it("detecta conflito de horário do profissional", async () => {
    const a = await login("clinica-a", "admin@a.local");
    const patient = await request(app)
      .post("/api/v1/patients")
      .set("Authorization", `Bearer ${a.accessToken}`)
      .send({ name: "Paciente Conflito" })
      .expect(201);
    const professional = await request(app)
      .post("/api/v1/professionals")
      .set("Authorization", `Bearer ${a.accessToken}`)
      .send({ name: "Dr. Conflito", specialty: "Cardiologia" })
      .expect(201);

    const slot = {
      patientId: patient.body.id,
      professionalId: professional.body.id,
      startsAt: "2027-02-01T10:00:00.000Z",
      endsAt: "2027-02-01T10:45:00.000Z",
    };
    await request(app)
      .post("/api/v1/appointments")
      .set("Authorization", `Bearer ${a.accessToken}`)
      .send(slot)
      .expect(201);
    await request(app)
      .post("/api/v1/appointments")
      .set("Authorization", `Bearer ${a.accessToken}`)
      .send({ ...slot, startsAt: "2027-02-01T10:30:00.000Z", endsAt: "2027-02-01T11:15:00.000Z" })
      .expect(409);
  });

  it("pagina e busca pacientes", async () => {
    const a = await login("clinica-a", "admin@a.local");
    for (let i = 0; i < 5; i += 1) {
      await request(app)
        .post("/api/v1/patients")
        .set("Authorization", `Bearer ${a.accessToken}`)
        .send({ name: `Paciente Pagina ${i}` })
        .expect(201);
    }
    const page = await request(app)
      .get("/api/v1/patients?search=Paciente%20Pagina&page=2&pageSize=2")
      .set("Authorization", `Bearer ${a.accessToken}`)
      .expect(200);
    expect(page.body.total).toBe(5);
    expect(page.body.items).toHaveLength(2);
    expect(page.body.page).toBe(2);
  });

  it("validação retorna 400 com detalhes", async () => {
    const a = await login("clinica-a", "admin@a.local");
    const res = await request(app)
      .post("/api/v1/patients")
      .set("Authorization", `Bearer ${a.accessToken}`)
      .send({ name: "X", email: "nao-e-email" })
      .expect(400);
    expect(res.body.error.code).toBe("validation_error");
  });

  it("ações geram log de auditoria visível ao admin do tenant", async () => {
    const a = await login("clinica-a", "admin@a.local");
    const logs = await request(app)
      .get("/api/v1/audit-logs?pageSize=50")
      .set("Authorization", `Bearer ${a.accessToken}`)
      .expect(200);
    const actions = logs.body.items.map((l: { action: string }) => l.action);
    expect(actions).toContain("patient.created");
    expect(actions).toContain("auth.login");
    expect(
      logs.body.items.every((l: { tenantId: string }) => l.tenantId === tenantA.id),
    ).toBe(true);
  });
});
