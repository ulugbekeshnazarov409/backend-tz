# approval-service

Backend service that accepts content-approval requests before publication and records the final decision. Neighbouring products (publications, scenarios, materials, users, workspaces) are referenced by opaque identifiers only — this service owns nothing but the approval process.

- **Stack:** NestJS 11 (TypeScript 6) · PostgreSQL 16 · TypeORM 1.0 (migrations) · Jest 30 · Swagger
- **Design notes:** see [DESIGN.md](./DESIGN.md)
- **Engineering, security & roadmap:** see [ROADMAP.md](./ROADMAP.md)

## Для проверяющего — быстрый запуск / For reviewer

Распаковали zip? Два способа.

**Способ 1 (проще всего — нужен только Docker):**
```bash
docker compose up --build
```
Миграции применяются автоматически. Сервис на `http://localhost:3000`, Swagger UI — `http://localhost:3000/docs`. Ни Node, ни ручных миграций не требуется.

**Способ 2 (dev на хосте — нужны Node 22+ и Docker):**
```bash
npm install
npm run dev   # поднимает Postgres (ждёт healthy) + applies migrations + watch-режим
```
`npm run dev` самодостаточен. Если запускаете сервер отдельно через `npm run start:dev`,
сначала один раз выполните `npm run migration:run` (иначе таблиц не будет).

Тесты: `npm test` (юнит, без БД) и, при поднятой БД, `TEST_DB_NAME=approval_test npm run test:e2e`.

> `.env` создавать необязательно — дефолты совпадают с docker-compose.
> `node_modules/` и `dist/` в zip не входят (ставятся `npm install` / `npm run build`).

## Quick start (Docker)

```bash
cp .env.example .env
docker compose up --build
```

The app container runs pending migrations on startup, then serves on `http://localhost:3000`.

Check it:

```bash
curl localhost:3000/health   # {"status":"ok"}
curl localhost:3000/ready    # DB-backed readiness
```

## Local development (backend on host, Postgres in Docker)

One command — brings up Postgres (waits until healthy), applies migrations, and
starts the backend in watch mode:

```bash
npm install
cp .env.example .env    # optional; defaults already match the compose DB
npm run dev             # = db up --wait  +  migration:run  +  nest start --watch
```

Running the server on its own (`npm run start:dev`) skips migrations — run
`npm run migration:run` once first, otherwise the outbox relay logs a one-time
warning that the tables are missing.

Helper scripts: `npm run db:up` / `npm run db:down`. `.env` is loaded via `dotenv`,
so it is authoritative for both the app and the `migration:*` CLI on the host.

## API docs (Swagger)

With the app running, open **http://localhost:3000/docs** (OpenAPI JSON at `/docs-json`).
Use the **Authorize** button to set the `X-Auth-Context` header, then "Try it out"
on any endpoint. The create endpoint also exposes the optional `Idempotency-Key` header.

## Auth (local stub)

There is **no real auth**. Every request to `/api/v1/...` must carry an
`X-Auth-Context` header: **base64 of a JSON object** describing the caller.

```json
{
  "workspaceId": "ws_1",
  "userId": "usr_admin",
  "scopes": ["approval:read", "approval:create", "approval:decide", "approval:cancel"]
}
```

```bash
CTX=$(printf '{"workspaceId":"ws_1","userId":"usr_admin","scopes":["approval:read","approval:create","approval:decide","approval:cancel"]}' | base64 -w0)
```

Rules enforced by `AuthGuard`:

| Situation | Result |
|-----------|--------|
| Header missing / malformed / incomplete | `401` |
| `workspace_id` in the URL ≠ `workspaceId` in the context | `403` |
| Missing a scope the route requires | `403` |

Scope → action mapping:

| Scope | Needed for |
|-------|-----------|
| `approval:read` | list / get |
| `approval:create` | create |
| `approval:decide` | approve / reject |
| `approval:cancel` | cancel |

`/health` and `/ready` are open (no header).

## API

Base: `/api/v1/workspaces/{workspace_id}/approval-requests`

| Method | Path | Scope | Notes |
|--------|------|-------|-------|
| `GET` | `/health` | — | liveness |
| `GET` | `/ready` | — | readiness (DB ping) |
| `POST` | `` | `approval:create` | create; honours `Idempotency-Key` header |
| `GET` | `` | `approval:read` | list (`?status=&limit=&offset=`) |
| `GET` | `/{request_id}` | `approval:read` | single |
| `POST` | `/{request_id}/approve` | `approval:decide` | body `{ "comment": "..." }` |
| `POST` | `/{request_id}/reject` | `approval:decide` | body `{ "reason": "..." }` |
| `POST` | `/{request_id}/cancel` | `approval:cancel` | body `{ "reason": "..." }` |

### Create example

```bash
curl -X POST localhost:3000/api/v1/workspaces/ws_1/approval-requests \
  -H "X-Auth-Context: $CTX" \
  -H "Idempotency-Key: req-0001" \
  -H "Content-Type: application/json" \
  -d '{
    "sourceType": "publication",
    "sourceId": "pub_123",
    "title": "Instagram reel draft",
    "description": "Needs final approval",
    "reviewerUserIds": ["usr_1", "usr_2"]
  }'
```

`sourceType` ∈ `publication | scenario | edit | external`. Repeating the same
`Idempotency-Key` in the same workspace returns the original request instead of
creating a duplicate.

## Tests

```bash
# Unit tests — no database required
npm test

# End-to-end — needs Postgres. Uses a throwaway schema (synchronize + dropSchema).
docker compose up -d db
TEST_DB_NAME=approval_test npm run test:e2e
```

> Create the test database once: `docker compose exec db createdb -U approval approval_test`
> (or set `TEST_DB_NAME=approval` to reuse the dev DB — the e2e run drops and
> recreates the schema on start).

## Migrations

```bash
npm run migration:run       # apply
npm run migration:revert    # roll back the latest
npm run migration:generate -- src/database/migrations/<Name>   # after entity changes
```

## Common commands

| Command | Purpose |
|---------|---------|
| `npm run dev` | Postgres up + watch-mode dev server |
| `npm run db:up` / `npm run db:down` | start / stop the Postgres container |
| `npm run start:dev` | watch-mode dev server (DB must be up) |
| `npm run build` | compile to `dist/` |
| `npm run lint` | eslint + prettier |
| `npm test` | unit tests |
| `npm run test:e2e` | e2e tests (needs Postgres) |

## Соответствие ТЗ (spec conformance)

Каждое требование задания и где оно реализовано.

### Эндпоинты
| ТЗ | Реализация |
|----|-----------|
| `GET /health`, `GET /ready` | `src/health/health.controller.ts` |
| `POST /api/v1/workspaces/{workspace_id}/approval-requests` | `ApprovalController.create` |
| `GET .../approval-requests` | `ApprovalController.list` |
| `GET .../approval-requests/{request_id}` | `ApprovalController.getOne` |
| `POST .../{request_id}/approve` \| `/reject` \| `/cancel` | `ApprovalController.approve/reject/cancel` |

### Контракты
| ТЗ | Реализация |
|----|-----------|
| create: `sourceType, sourceId, title, description?, reviewerUserIds` | `dto/create-approval-request.dto.ts` |
| approve `{comment}` / reject `{reason}` / cancel `{reason}` | `dto/decision.dto.ts` |
| `sourceType`: publication / scenario / edit / external | `enums.ts` (`SourceType`) |

### Auth и права
| ТЗ | Реализация |
|----|-----------|
| auth-заглушка: workspace + user + список действий | `X-Auth-Context` (base64 JSON), `auth.guard.ts` |
| `approval:read` → чтение | `@RequiredScopes(READ)` на list/get |
| `approval:create` → создание | `@RequiredScopes(CREATE)` на create |
| `approval:decide` → approve/reject | `@RequiredScopes(DECIDE)` на approve/reject |
| `approval:cancel` → cancel | `@RequiredScopes(CANCEL)` на cancel |

### Ограничения
| ТЗ | Реализация |
|----|-----------|
| изоляция данных workspace | guard (URL `workspace_id` == контекст) + фильтр по `workspace_id` в каждом запросе; чужой id → 404 |
| повтор запроса без дублей | заголовок `Idempotency-Key` + партиальный unique `(workspace_id, idempotency_key)`; повтор → исходная запись |
| нет перехода между финальными состояниями | `FINAL_STATUSES` + `pessimistic_write` lock в транзакции → 409 |
| след «кто и что изменил» | `audit_logs`, одна запись на изменение, в той же транзакции |
| готовность к событиям | `outbox_events` (transactional outbox), событие в одной транзакции с изменением |
| нет секретов в ответах/логах/событиях | whitelist-DTO + `forbidNonWhitelisted`, response-mapper, `common/redaction.ts` |

### Технические требования
| ТЗ | Реализация |
|----|-----------|
| PostgreSQL / SQLite | PostgreSQL 16 (docker-compose) |
| миграции | TypeORM migrations (`src/database/migrations/`) |
| Dockerfile + docker-compose.yml | оба присутствуют (multi-stage, non-root, healthcheck) |
| автоматические тесты | Jest: 9 unit + 13 e2e |
| README + короткий DESIGN.md | этот файл + [DESIGN.md](./DESIGN.md) |

> Стек — NestJS (ТЗ явно допускает «другой backend stack, если его легко запустить локально»).
> Swagger (`/docs`), CI, request-id, Docker-hardening — дополнения сверх минимума ТЗ, требований не нарушают.
