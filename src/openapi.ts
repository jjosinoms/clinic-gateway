const idParam = {
  name: "id",
  in: "path",
  required: true,
  schema: { type: "string", format: "uuid" },
};
const pageParams = [
  { name: "page", in: "query", schema: { type: "integer", minimum: 1, default: 1 } },
  {
    name: "pageSize",
    in: "query",
    schema: { type: "integer", minimum: 1, maximum: 100, default: 20 },
  },
  { name: "search", in: "query", schema: { type: "string" } },
];
const ok = (description: string) => ({ description });
const crud = (tag: string, summary: string) => ({
  get: { tags: [tag], summary: `Listar ${summary}`, parameters: pageParams, responses: { 200: ok("Página de resultados") } },
  post: { tags: [tag], summary: `Criar ${summary}`, responses: { 201: ok("Criado"), 400: ok("Validação"), 403: ok("Sem permissão") } },
});
const crudById = (tag: string, summary: string) => ({
  get: { tags: [tag], summary: `Obter ${summary}`, parameters: [idParam], responses: { 200: ok("OK"), 404: ok("Não encontrado neste tenant") } },
  patch: { tags: [tag], summary: `Atualizar ${summary}`, parameters: [idParam], responses: { 200: ok("OK"), 404: ok("Não encontrado") } },
  delete: { tags: [tag], summary: `Excluir ${summary}`, parameters: [idParam], responses: { 204: ok("Excluído"), 403: ok("Sem permissão"), 404: ok("Não encontrado") } },
});

export const openApiSpec = {
  openapi: "3.0.3",
  info: {
    title: "Clinic Gateway API",
    version: "1.0.0",
    description:
      "Gateway multi-tenant de gestão de clínicas e consultórios. " +
      "O tenant é sempre derivado do token JWT — nenhum endpoint aceita tenantId do cliente. " +
      "Projeto de portfólio, sem uso em produção.",
  },
  servers: [{ url: "/api/v1" }],
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
    },
    schemas: {
      LoginRequest: {
        type: "object",
        required: ["tenantSlug", "email", "password"],
        properties: {
          tenantSlug: { type: "string", example: "clinica-vida" },
          email: { type: "string", format: "email" },
          password: { type: "string", format: "password" },
        },
      },
      TokenPair: {
        type: "object",
        properties: {
          accessToken: { type: "string" },
          refreshToken: { type: "string" },
          tokenType: { type: "string", example: "Bearer" },
          expiresIn: { type: "integer", example: 900 },
        },
      },
      Patient: {
        type: "object",
        required: ["name"],
        properties: {
          name: { type: "string" },
          email: { type: ["string", "null"], format: "email" },
          phone: { type: ["string", "null"] },
          birthDate: { type: ["string", "null"], format: "date" },
          notes: { type: ["string", "null"] },
        },
      },
      Professional: {
        type: "object",
        required: ["name", "specialty"],
        properties: {
          name: { type: "string" },
          specialty: { type: "string" },
          email: { type: ["string", "null"], format: "email" },
          active: { type: "boolean" },
        },
      },
      Appointment: {
        type: "object",
        required: ["patientId", "professionalId", "startsAt", "endsAt"],
        properties: {
          patientId: { type: "string", format: "uuid" },
          professionalId: { type: "string", format: "uuid" },
          startsAt: { type: "string", format: "date-time" },
          endsAt: { type: "string", format: "date-time" },
          status: { type: "string", enum: ["scheduled", "confirmed", "cancelled", "completed"] },
          reason: { type: ["string", "null"] },
        },
      },
      Error: {
        type: "object",
        properties: {
          error: {
            type: "object",
            properties: {
              code: { type: "string" },
              message: { type: "string" },
              details: { type: "object" },
            },
          },
        },
      },
    },
  },
  security: [{ bearerAuth: [] }],
  paths: {
    "/health/live": {
      get: { tags: ["Health"], summary: "Liveness", security: [], responses: { 200: ok("Vivo") } },
    },
    "/health/ready": {
      get: { tags: ["Health"], summary: "Readiness (banco acessível)", security: [], responses: { 200: ok("Pronto"), 503: ok("Banco indisponível") } },
    },
    "/auth/login": {
      post: {
        tags: ["Auth"],
        summary: "Login (tenant + e-mail + senha)",
        security: [],
        requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/LoginRequest" } } } },
        responses: { 200: ok("Par de tokens"), 401: ok("Credenciais inválidas") },
      },
    },
    "/auth/refresh": {
      post: { tags: ["Auth"], summary: "Rotacionar refresh token", security: [], responses: { 200: ok("Novo par de tokens"), 401: ok("Refresh inválido/reutilizado") } },
    },
    "/auth/logout": {
      post: { tags: ["Auth"], summary: "Revogar família do refresh token", security: [], responses: { 204: ok("Revogado") } },
    },
    "/auth/me": {
      get: { tags: ["Auth"], summary: "Usuário e tenant da sessão", responses: { 200: ok("OK"), 401: ok("Não autenticado") } },
    },
    "/users": {
      get: { tags: ["Users"], summary: "Listar usuários do tenant (admin)", parameters: pageParams, responses: { 200: ok("OK"), 403: ok("Somente admin") } },
      post: { tags: ["Users"], summary: "Criar usuário no tenant (admin)", responses: { 201: ok("Criado"), 403: ok("Somente admin"), 409: ok("E-mail já existe no tenant") } },
    },
    "/patients": crud("Patients", "pacientes"),
    "/patients/{id}": crudById("Patients", "paciente"),
    "/professionals": crud("Professionals", "profissionais"),
    "/professionals/{id}": crudById("Professionals", "profissional"),
    "/appointments": crud("Appointments", "agendamentos"),
    "/appointments/{id}": crudById("Appointments", "agendamento"),
    "/audit-logs": {
      get: { tags: ["Audit"], summary: "Logs de auditoria do tenant (admin)", parameters: pageParams, responses: { 200: ok("OK"), 403: ok("Somente admin") } },
    },
  },
};
