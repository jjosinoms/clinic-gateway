# Clinic Gateway — Gateway Multi-Tenant de Clínicas e Consultórios

> **Projeto de portfólio**, construído com apoio de IA para demonstrar habilidades de
> backend e arquitetura. Não está em produção, não tem clientes e todos os dados do
> seed são fictícios.

API REST multi-tenant para gestão de clínicas e consultórios: cada clínica (tenant)
tem seus próprios usuários, pacientes, profissionais e agendamentos, com isolamento
garantido no servidor.

[English version](README.en.md)

## Como rodar (clone-and-run)

Pré-requisito: Docker com Compose.

```bash
docker compose up --build
```

- Interface de demonstração: <http://localhost:8080>
- Swagger/OpenAPI: <http://localhost:8080/docs>
- Health: <http://localhost:8080/api/v1/health/ready>

Login de demonstração (seed local, dados fictícios):

| Campo | Valor |
|---|---|
| Clínica (slug) | `clinica-vida` |
| E-mail | `admin@clinica-vida.local` |
| Senha | `Demo@12345` (variável `SEED_PASSWORD`) |

Também existem `profissional@…` e `recepcao@…`, e um segundo tenant
`consultorio-sorriso` para testar o isolamento entre clínicas.

### Rodar sem Docker (desenvolvimento)

```bash
npm install
npm test          # testes de integração (store em memória)
npm run dev       # API em http://localhost:3000 (sem DATABASE_URL usa memória)
```

Com PostgreSQL: defina `DATABASE_URL` (veja `.env.example`), depois
`npm run migrate && npm run seed && npm run dev`.

## Arquitetura

```
Navegador ──> Nginx (proxy reverso + UI estática)
                 └── /api ──> API Node.js/TypeScript (Express)
                                ├── PostgreSQL (dados, via SQL parametrizado)
                                └── Redis (rate limiting distribuído)
```

- **API**: Node.js + TypeScript + Express, validação com Zod, logs estruturados
  com Pino (com redação de segredos), Helmet e CORS restrito.
- **Persistência**: PostgreSQL acessado com `pg` e SQL parametrizado (sem ORM,
  para deixar explícito o filtro por tenant em cada consulta). Existe também uma
  implementação em memória do mesmo contrato, usada nos testes de integração.
- **Frontend**: UI mínima em HTML/CSS/JS puro servida pelo Nginx. A escolha foi
  deliberada para manter o foco na API; em um produto real, esta camada seria
  Angular (minha stack principal de frontend) consumindo os mesmos endpoints.
- **Redis**: contador do rate limiting quando `REDIS_URL` está definido; sem ele,
  o limite é aplicado em memória (instância única).

## Segurança e decisões

- **Isolamento multi-tenant**: o `tenantId` vem **exclusivamente do token JWT**.
  Nenhum endpoint aceita `tenantId` do cliente (campos extras são descartados na
  validação) e toda consulta filtra por `tenant_id`. Acessar um registro de outro
  tenant retorna `404`, sem vazar a existência do dado. Há testes de integração
  provando leitura/edição/exclusão cruzadas bloqueadas e agendamento com
  paciente de outro tenant rejeitado.
- **Autenticação**: JWT de acesso curto (15 min) + refresh token opaco com
  **rotação a cada uso** e **detecção de reuso** (reusar um refresh revogado
  revoga toda a família de tokens). Refresh tokens são guardados só como hash
  SHA-256. Senhas com bcrypt (custo 12) e login com tempo de resposta
  equalizado para não enumerar e-mails.
- **RBAC**: papéis `admin`, `professional` e `reception`. Exemplos: só admin
  cria usuários/profissionais e lê auditoria; recepção agenda e cadastra
  pacientes, mas não exclui pacientes.
- **Auditoria**: login (sucesso/falha) e mutações geram registros em
  `audit_logs`, consultáveis pelo admin do próprio tenant.
- **Rate limiting**: limite geral por IP e limite mais estrito nas rotas de
  autenticação.
- **Erros consistentes**: formato único `{ error: { code, message, details? } }`,
  sem stack traces para o cliente.
- **Segredos**: nenhum segredo real no código. `.env.example` documenta as
  variáveis; os valores do `docker-compose.yml` são apenas para desenvolvimento
  local e devem ser trocados em qualquer ambiente real. Em produção a API
  recusa subir com `JWT_SECRET` fraco.
- **Conflito de agenda**: agendamentos sobrepostos do mesmo profissional são
  rejeitados com `409` (cancelados não bloqueiam o horário).

## Funcionalidades

- Tenants (clínicas), usuários com papéis, pacientes, profissionais e agendamentos.
- CRUD completo com paginação (`page`, `pageSize`, `search`).
- Health checks de liveness e readiness (readiness verifica o banco).
- OpenAPI 3 em `/openapi.json` e Swagger UI em `/docs`.
- Seed realista e **idempotente** (rodar de novo não duplica dados).
- CI no GitHub Actions: lint, typecheck, testes, build, migrações e seed contra
  PostgreSQL real.

## Testes

```bash
npm test
```

17 testes (Vitest + Supertest) cobrindo autenticação, rotação e
reuso de refresh token, isolamento entre tenants, RBAC, conflito de horário,
paginação/busca, validação e auditoria.

## Limitações (honestas)

- Projeto de portfólio: sem uso em produção, sem clientes, sem dados reais.
- Os testes de integração rodam sobre a implementação em memória do contrato de
  persistência; a implementação PostgreSQL é exercitada no CI (migrações +
  seed) e no Compose, mas ainda não tem uma suíte própria de integração.
- Sem recuperação de senha, confirmação de e-mail, 2FA ou SSO.
- Rate limiting por IP apenas; sem limite por usuário/tenant.
- Sem filas de jobs neste projeto (alertas/relatórios assíncronos são outro
  projeto do portfólio).
- A UI é mínima de propósito; não é um painel operacional completo.

## Estrutura

```
src/
  app.ts          rotas, RBAC, validação, auditoria
  auth.ts         JWT, refresh com rotação/revogação, bcrypt
  pg-store.ts     persistência PostgreSQL (SQL parametrizado)
  memory-store.ts persistência em memória (testes/dev)
  migrations.ts   schema SQL
  seed-data.ts    seed idempotente
  rate-limit.ts   rate limiting (Redis ou memória)
  openapi.ts      especificação OpenAPI
frontend/         UI mínima de demonstração
nginx/            proxy reverso
tests/            testes de integração
```
