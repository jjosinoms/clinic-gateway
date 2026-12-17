# Clinic Gateway — Multi-Tenant Gateway for Clinics

> **Portfolio project**, built with AI assistance to demonstrate backend and
> architecture skills. It is not in production, has no customers, and all seed
> data is fictional.

Multi-tenant REST API for clinic management: each clinic (tenant) has its own
users, patients, professionals, and appointments, with server-side isolation.

[Versão em português](README.md)

## Run it (clone-and-run)

Requirement: Docker with Compose.

```bash
docker compose up --build
```

- Demo UI: <http://localhost:8080>
- Swagger/OpenAPI: <http://localhost:8080/docs>
- Health: <http://localhost:8080/api/v1/health/ready>

Demo login (local seed, fictional data): tenant slug `clinica-vida`,
e-mail `admin@clinica-vida.local`, password `Demo@12345` (`SEED_PASSWORD`).
A second tenant, `consultorio-sorriso`, exists to verify tenant isolation.

### Run without Docker (development)

```bash
npm install
npm test    # integration tests (in-memory store)
npm run dev # API on http://localhost:3000 (in-memory without DATABASE_URL)
```

With PostgreSQL: set `DATABASE_URL` (see `.env.example`), then
`npm run migrate && npm run seed && npm run dev`.

## Architecture

```
Browser ──> Nginx (reverse proxy + static UI)
               └── /api ──> Node.js/TypeScript API (Express)
                              ├── PostgreSQL (parameterized SQL)
                              └── Redis (distributed rate limiting)
```

- **API**: Node.js + TypeScript + Express, Zod validation, structured Pino
  logs (with secret redaction), Helmet, restricted CORS.
- **Persistence**: PostgreSQL via `pg` with parameterized SQL (no ORM, so the
  tenant filter is explicit in every query). An in-memory implementation of
  the same contract powers the integration tests.
- **Frontend**: minimal plain HTML/CSS/JS UI served by Nginx, deliberately
  small to keep the focus on the API. In a real product this layer would be
  Angular (the author's main frontend stack) consuming the same endpoints.
- **Redis**: rate-limit counters when `REDIS_URL` is set; in-memory fallback
  for single-instance development.

## Security decisions

- **Tenant isolation**: `tenantId` comes **only from the JWT**. No endpoint
  accepts a client-supplied `tenantId` (extra fields are stripped during
  validation) and every query filters by `tenant_id`. Cross-tenant access
  returns `404` without leaking existence. Integration tests prove blocked
  cross-tenant read/update/delete and cross-tenant appointment rejection.
- **Auth**: short-lived JWT access tokens (15 min) + opaque refresh tokens
  with **rotation on every use** and **reuse detection** (replaying a revoked
  refresh token revokes the whole token family). Refresh tokens are stored
  only as SHA-256 hashes. Passwords use bcrypt (cost 12); login response
  timing is equalized to avoid e-mail enumeration.
- **RBAC**: `admin`, `professional`, and `reception` roles. Only admins
  manage users/professionals and read audit logs; reception can book and
  register patients but cannot delete them.
- **Audit trail**: logins (success/failure) and mutations are recorded in
  `audit_logs`, readable by the tenant's admin only.
- **Rate limiting**: general per-IP limit plus a stricter limit on auth routes.
- **Consistent errors**: single `{ error: { code, message, details? } }`
  shape, no stack traces leaked to clients.
- **Secrets**: no real secrets in code. `.env.example` documents the
  variables; Compose defaults are for local development only. In production
  the API refuses to boot with a weak `JWT_SECRET`.
- **Schedule conflicts**: overlapping appointments for the same professional
  are rejected with `409` (cancelled ones don't block the slot).

## Features

- Tenants, role-based users, patients, professionals, appointments.
- Full CRUD with pagination (`page`, `pageSize`, `search`).
- Liveness and readiness health checks (readiness checks the database).
- OpenAPI 3 at `/openapi.json`, Swagger UI at `/docs`.
- Realistic, **idempotent** seed.
- GitHub Actions CI: lint, typecheck, tests, build, migrations and seed
  against a real PostgreSQL.

## Tests

```bash
npm test
```

17 integration tests (Vitest + Supertest) covering authentication, refresh
rotation/reuse, tenant isolation, RBAC, schedule conflicts,
pagination/search, validation, and audit logs.

## Honest limitations

- Portfolio project: no production use, no customers, no real data.
- Integration tests run against the in-memory persistence implementation; the
  PostgreSQL implementation is exercised in CI (migrations + seed) and in
  Compose, but does not yet have its own integration suite.
- No password recovery, e-mail confirmation, 2FA, or SSO.
- Per-IP rate limiting only; no per-user/per-tenant limits.
- No job queues in this project (async alerts/reports are a separate
  portfolio project).
- The UI is intentionally minimal, not a full operational panel.
