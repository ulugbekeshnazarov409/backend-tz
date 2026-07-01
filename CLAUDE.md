# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

`approval-service` — a NestJS 10 + TypeScript service that manages the lifecycle of content-approval requests. Neighbouring products (publications, scenarios, users, workspaces) exist only as **opaque string ids**; this service owns nothing but the approval process. Multi-tenant by `workspace_id`.

Stack: **NestJS 11 · TypeScript 6 · TypeORM 1.0 · PostgreSQL 16 · Jest 30 · Swagger 11**. Full run/test docs live in `README.md`; design rationale and trade-offs in `DESIGN.md`.

ESLint uses **flat config** (`eslint.config.mjs`, ESLint 10 + `typescript-eslint` meta package) — no `.eslintrc`. `tsconfig.json` sets `strictPropertyInitialization: false` (required by TypeORM entity / DI field style under TS6), explicit `rootDir: ./src`, and `types: ["node","jest"]` (TS6 + ts-jest needs it for Jest globals). API docs: Swagger UI at `/docs`, OpenAPI JSON at `/docs-json`.

> Note: this repo is **TypeORM**, not Prisma. Ignore any Prisma/`@prisma/client` snippets from chat history — entities are TypeORM classes and the schema is owned by SQL migrations.

## Commands

```bash
npm run build           # nest build -> dist/
npm run start:dev       # watch-mode dev server (needs DB up)
npm run lint            # eslint --fix over {src,test}
npm test                # UNIT tests only (no DB needed)
npm run test:e2e        # e2e — REQUIRES Postgres running
npm run migration:run   # apply migrations (source of truth for schema)
npm run migration:generate -- src/database/migrations/<Name>   # after entity edits
npm run migration:revert
```

Run a single test:
```bash
npm test -- src/auth/auth.guard.spec.ts       # one unit file
npm test -- -t "rejects cross-workspace"      # by test name
npm run test:e2e -- -t "idempotent"           # one e2e case
```

### DB for tests / local run
e2e needs a live Postgres and a **separate test database** (it drops+recreates the schema via `synchronize`+`dropSchema` — never point it at real data):
```bash
docker compose up -d db
docker compose exec db createdb -U approval approval_test   # once
TEST_DB_NAME=approval_test npm run test:e2e
```
Full stack (app runs migrations on container start): `docker compose up --build`.

## Architecture — the non-obvious parts

Feature modules under `src/`: `approval` (aggregate + HTTP), `auth`, `audit`, `outbox`, `common`, `health`, `config`, `database`. The pieces that only make sense read together:

- **One guard does auth + isolation + authz** (`auth/auth.guard.ts`). It decodes the base64-JSON `X-Auth-Context` header into an `AuthContext` (401 on missing/malformed), enforces that the URL `:workspace_id` equals the caller's `workspaceId` (403), and checks route `@RequiredScopes(...)` (403). Applied per-controller (`@UseGuards(AuthGuard)` on `ApprovalController`) so `/health` + `/ready` stay open. There is **no real auth** — swapping the stub is a single guard change; controllers/services only ever see the decoded `AuthContext`.

- **Audit + outbox are written in the SAME transaction as the state change.** `ApprovalService` opens `dataSource.transaction(...)` and passes the `EntityManager` into `AuditService.record(m, ...)` and `OutboxService.emit(m, ...)`. Those services are transaction-agnostic by design (they take a manager, never inject a repo). This is the transactional-outbox pattern: state and event can never diverge. No broker ships — a future relay polls `outbox_events WHERE published_at IS NULL`.

- **State machine is enforced at the DB row, not in app memory.** `enums.ts` defines `FINAL_STATUSES`. Every decision (`approve/reject/cancel` → private `decide()`) loads the row with a `pessimistic_write` lock inside the tx, returns **409** if already final, then updates. This is what guarantees "no final→final transition" under concurrency.

- **Idempotency is a DB constraint, not app logic.** Partial unique index `(workspace_id, idempotency_key)` (see migration + entity `@Index`). `create()` catches Postgres `23505` and returns the **already-existing** row, so a repeated `Idempotency-Key` header is a safe no-op returning the original resource.

- **Secret hygiene has three layers** (constraint: no tokens/emails/storage-keys/signed-urls/provider-payloads in responses, logs, or events):
  1. `ValidationPipe` with `whitelist` + `forbidNonWhitelisted` (`main.ts`) rejects unknown fields → secrets can't enter.
  2. Responses are built through `ApprovalResponseDto.from()` (explicit whitelist), never by serialising entities.
  3. `common/redaction.ts` `redact()` masks sensitive-looking keys; used by the outbox emitter and the exception filter. 500s never leak stack/driver detail.

## Conventions that will bite you

- **`database/data-source.ts` is used by both the running app and the TypeORM CLI.** Entities are glob-loaded by `**/*.entity.{ts,js}`, migrations by `database/migrations/*`. A new entity is auto-discovered; a new table still needs a hand-written or generated migration.
- **Runtime always uses migrations** (`synchronize:false`). `synchronize:true` appears *only* in `test/test-app.factory.ts` for fast e2e schema setup.
- **camelCase in TS, snake_case in the DB** (`@Column({ name: '...' })`). When adding a field, keep the response mapper (`approval-response.dto.ts`) and the event payload (`ApprovalService.eventPayload`) in sync — and confirm the field carries no secret before exposing it.
- Idempotency is keyed off the `Idempotency-Key` **header**, not the body.
- The Docker image runs `docker-entrypoint.sh` → `migration:run` against compiled `dist/database/data-source.js` before starting; migrations must compile to JS.
- `tsconfig.json` deliberately has **no `incremental`** — with nest-cli's `deleteOutDir` it caused partial `dist/` output (only `main.js` emitted). Don't re-add it.
- CI is `.github/workflows/ci.yml` (Postgres service, runs lint/build/unit/e2e). `main.ts` mints/echoes an `x-request-id` (functional middleware) and calls `enableShutdownHooks()`.
