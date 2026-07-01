# Журнал выполненных работ — approval-service

> Документ ведётся на русском языке и дополняется по мере выполнения задач.
> Проект: сервис согласования контента (тестовое задание).
> Стек: **NestJS 10 · TypeScript · PostgreSQL 16 · TypeORM · Jest · Docker**.

---

## Оглавление
1. [Принятые решения по архитектуре](#1-принятые-решения-по-архитектуре)
2. [Структура проекта](#2-структура-проекта)
3. [Реализованные требования](#3-реализованные-требования)
4. [База данных и миграции](#4-база-данных-и-миграции)
5. [Тесты](#5-тесты)
6. [Docker (усиление безопасности)](#6-docker-усиление-безопасности)
7. [Проверки и результаты](#7-проверки-и-результаты)
8. [Что осталось / возможные улучшения](#8-что-осталось--возможные-улучшения)
9. [Хронология](#9-хронология)

---

## 1. Принятые решения по архитектуре

| Вопрос | Выбор | Почему |
|--------|-------|--------|
| Backend-стек | NestJS + TypeScript | Совпадает с существующим каркасом `src/` (interceptors/pipes/filters/modules) |
| База данных | PostgreSQL 16 | Прод-подобная, запускается в docker-compose |
| ORM / миграции | TypeORM | Нативно интегрируется в Nest, даёт CLI-миграции |
| События | **Transactional outbox** | Надёжнее, чем `EventEmitter2`: событие и изменение состояния пишутся в одной транзакции и не могут разойтись. Брокер не нужен, но путь интеграции чистый |
| Auth (локально) | Заглушка через заголовок `X-Auth-Context` (base64-JSON) | Достаточно для локального запуска; замена на реальный провайдер — это правка одного guard |

> Важно: проект написан на **TypeORM**, а не на Prisma. Prisma-примеры из переписки — это альтернативные идеи, в код они не вносились.

---

## 2. Структура проекта

```
src/
  approval/      # агрегат: entity, dto, service, controller, enums
  auth/          # AuthGuard (стаб + изоляция + проверка scope), типы, декораторы
  audit/         # AuditLog entity + сервис (пишет в переданную транзакцию)
  outbox/        # OutboxEvent entity + сервис (транзакционный outbox)
  common/        # фильтр исключений, функция redact() для маскировки секретов
  health/        # /health (liveness), /ready (readiness с проверкой БД)
  config/        # чтение конфигурации из ENV
  database/      # data-source.ts + миграции
test/            # e2e-тесты + фабрика тестового приложения
Dockerfile, docker-compose.yml, docker-entrypoint.sh
README.md, DESIGN.md, CLAUDE.md, WORKLOG.ru.md
```

---

## 3. Реализованные требования

| Требование задания | Как реализовано |
|--------------------|-----------------|
| Изоляция данных workspace | `AuthGuard`: `workspace_id` из URL обязан совпадать с workspace из контекста (403); плюс каждый запрос к БД фильтруется по `workspace_id`. Чужой/несуществующий id → **404** (не раскрываем существование ресурса в другом workspace) |
| Повтор запроса не создаёт дубли | Заголовок `Idempotency-Key` + частичный уникальный индекс `(workspace_id, idempotency_key)`. Повтор ловит ошибку Postgres `23505` и возвращает уже созданную запись |
| После финального решения — нельзя менять | Конечные статусы (`approved/rejected/cancelled`) защищены: строка блокируется `pessimistic_write` внутри транзакции, при финальном статусе → **409** |
| След «кто и что изменил» | Таблица `audit_logs`: одна запись на каждое успешное изменение, в той же транзакции |
| Готовность к событиям | Таблица `outbox_events`: событие пишется в одной транзакции с изменением. Позже relay-воркер опубликует их в брокер |
| Никаких секретов в ответах/логах/событиях | 3 слоя: `ValidationPipe` (whitelist + forbidNonWhitelisted) → секреты не входят; ответы строятся через `ApprovalResponseDto.from()` (белый список полей); `redact()` маскирует «секретные» ключи в логах/событиях; ошибки 500 не раскрывают stack/детали драйвера |

### HTTP API
- `GET /health`, `GET /ready`
- `POST /api/v1/workspaces/{workspace_id}/approval-requests` — создать (scope `approval:create`)
- `GET  .../approval-requests` — список (scope `approval:read`)
- `GET  .../approval-requests/{request_id}` — одна заявка (scope `approval:read`)
- `POST .../approve` — согласовать (scope `approval:decide`)
- `POST .../reject`  — отклонить (scope `approval:decide`)
- `POST .../cancel`  — отменить (scope `approval:cancel`)

### Формат Auth
Заголовок `X-Auth-Context` = base64 от JSON:
```json
{ "workspaceId": "ws_1", "userId": "usr_1", "scopes": ["approval:read", "approval:create", "approval:decide", "approval:cancel"] }
```

---

## 4. База данных и миграции

Три таблицы:
- **`approval_requests`** — корень агрегата. Индексы: частичный уникальный `(workspace_id, idempotency_key)`, а также `(workspace_id, created_at)` для листинга.
- **`audit_logs`** — только на добавление; `changes` (jsonb) хранит редактированный снимок «до/после».
- **`outbox_events`** — транзакционный outbox; частичный индекс по `published_at IS NULL` для дешёвого опроса.

Миграции — источник истины для схемы (`synchronize: false` в рантайме). Начальная миграция написана вручную (`InitSchema...`), использует `gen_random_uuid()` (расширение `pgcrypto`).

Команды:
```bash
npm run migration:run       # применить
npm run migration:revert    # откатить последнюю
npm run migration:generate -- src/database/migrations/<Name>
```

---

## 5. Тесты

- **Юнит-тесты** (без БД): `AuthGuard` (401/403 сценарии) и `redact()` — **9/9 пройдено**.
- **E2E** (нужен Postgres): полный сценарий — создание, идемпотентность, изоляция workspace, get/list, approve/reject/cancel, повторное финальное решение → 409, cross-workspace → 403, отсутствие scope → 403, отсутствие auth → 401, валидация тела → 400 — **12/12 пройдено**.

E2E использует отдельную тестовую БД со схемой через `synchronize + dropSchema` (реальные данные не трогаются).

```bash
npm test                                        # юнит
docker compose up -d db
docker compose exec db createdb -U approval approval_test
TEST_DB_NAME=approval_test npm run test:e2e     # e2e
```

---

## 6. Docker (усиление безопасности)

### Dockerfile (multi-stage)
- 3 стадии: `deps` (только прод-зависимости, `--ignore-scripts` — не запускаем postinstall-хуки), `build` (компиляция TS), `runtime` (минимальный образ).
- Непривилегированный пользователь `appuser` (UID 1001).
- `tini` как init — корректная обработка сигналов и «зомби»-процессов.
- `HEALTHCHECK` через встроенный `node http` (без лишних утилит).
- OCI-метки (`org.opencontainers.image.*`).
- Entrypoint (`docker-entrypoint.sh`) прогоняет миграции перед стартом (идемпотентно).

### docker-compose.yml
- `db`: healthcheck (`pg_isready`), `shm_size: 256mb`, `no-new-privileges`, `restart: unless-stopped`.
- `app`: запускается только после `db` (condition: service_healthy). Усиление:
  - `security_opt: no-new-privileges:true`
  - `cap_drop: ALL` (сброшены все Linux-capabilities)
  - `read_only: true` (файловая система корня только для чтения) + `tmpfs: /tmp`
  - лимиты CPU/памяти, `restart: unless-stopped`.
- Значения БД параметризованы через ENV (`${DB_USERNAME:-approval}` и т.д.).

Запуск всего стека:
```bash
docker compose up --build      # миграции применяются автоматически, сервис на :3000
```

---

## 7. Проверки и результаты

| Проверка | Результат |
|----------|-----------|
| `npm run build` | ✅ чисто |
| `npm run lint` | ✅ exit 0 |
| Юнит-тесты | ✅ 9/9 |
| E2E-тесты | ✅ 12/12 |
| `migration:run` на чистой БД | ✅ схема создана |
| Smoke: create → approve → повторное решение | ✅ 409; в `outbox_events` записаны `created`+`approved`; в `audit_logs` — `created`+`approved` |
| `docker build` | ✅ образ собран |
| `docker compose up` (hardened) | ✅ app `healthy`, миграции прогнаны, `/health` и `/ready` отвечают при `read_only` + `cap_drop ALL` |

---

## 7a. Dev-поток и Swagger

### Dev-поток (бэкенд на хосте, Postgres в Docker)
- В `data-source.ts` и `main.ts` добавлен `import 'dotenv/config'` — `.env` теперь
  читается как приложением, так и `migration:*` CLI на хосте (раньше конфиг БД
  считывался из `process.env` до загрузки `@nestjs/config`).
- Новые npm-скрипты: `db:up`, `db:down`, и `dev` (`db:up` + `start:dev`) — запуск
  всего окружения одной командой.
- Отдельный dev-контейнер для приложения не добавлялся (по решению — бэкенд на хосте).

### Swagger (OpenAPI)
- Подключён `@nestjs/swagger@^8` (версия 11 требует NestJS 11 — у нас 10).
- UI на **`/docs`**, JSON на `/docs-json`.
- Схема безопасности `auth-context` (apiKey в заголовке `X-Auth-Context`) — кнопка
  «Authorize» в UI шлёт заголовок при «Try it out».
- Декораторы `@ApiTags/@ApiSecurity/@ApiOperation/@ApiResponse/@ApiHeader` на
  контроллере; `@ApiProperty/@ApiPropertyOptional` на всех DTO (enum-поля дают
  выпадающие списки). Заголовок `Idempotency-Key` показан у `create`.
- Проверено: `/docs` → 200, в JSON 7 путей и схема `auth-context`; create через
  UI/curl → 201; e2e 12/12 без регрессий.

## 7b. Апгрейд стека до последних версий

Все пакеты подняты до актуальных версий, NestJS — до 11.

| Пакет | Было | Стало |
|-------|------|-------|
| NestJS (core/common/platform) | 10.4 | **11.1.27** |
| @nestjs/config | 3.3 | 4.0 |
| @nestjs/typeorm / terminus / swagger | 10 / 10 / 8 | 11 / 11 / **11.4.5** |
| TypeORM | 0.3.20 | **1.0.0** |
| TypeScript | 5.7 | **6.0.3** |
| ESLint | 8 (`.eslintrc.js`) | **10.6** (flat config `eslint.config.mjs`) |
| Jest / @types/jest | 29 | **30** |
| class-validator | 0.14 | 0.15 |

### Правки, потребовавшиеся под мажоры
- **TypeScript 6**: включил `strictPropertyInitialization` и потребовал явный
  `rootDir`; `baseUrl` объявлен устаревшим. В `tsconfig.json`:
  `strictPropertyInitialization: false` (стандарт для сущностей TypeORM/DTO),
  `rootDir: "./src"`, убран `baseUrl`, добавлен `types: ["node", "jest"]`
  (иначе ts-jest не видел глобалы Jest).
- **ESLint 10**: миграция на flat-config — удалён `.eslintrc.js`, добавлен
  `eslint.config.mjs` на базе мета-пакета `typescript-eslint` (заменил
  `@typescript-eslint/eslint-plugin` + `parser`).
- **NestJS 11 / Terminus 11 / TypeORM 1.0**: правок кода не потребовалось —
  `HealthCheckService`/`pingCheck`, `DataSource`, декораторы, миграции,
  `pessimistic_write`, jsonb работают как прежде. Бинарь миграций
  `typeorm-ts-node-commonjs` в TypeORM 1.0 сохранён.

### Проверки на новом стеке
build ✅ · lint (flat) ✅ · юнит 9/9 ✅ · e2e 12/12 ✅ · `migration:run` ✅ ·
smoke (`/health`, `/ready`, `/docs`=200, create→pending) ✅ · `docker build` ✅.

## 7c. Финализация: CI, полиш, доп. тесты, LICENSE

- **CI** — `.github/workflows/ci.yml`: на `push`/`pull_request`, Node 22, сервис
  `postgres:16` (БД `approval_test`); шаги `npm ci → lint → build → test → test:e2e`.
  YAML провалидирован.
- **Graceful shutdown** — `app.enableShutdownHooks()` в `main.ts`: пул TypeORM
  корректно закрывается по SIGTERM/SIGINT (проверено — приложение выходит без ошибок).
- **Request-id** — функциональный middleware в `main.ts`: берёт входящий
  `X-Request-Id` или генерирует `randomUUID()`, кладёт в запрос и в ответ. Замыкает
  трассировку с фильтром исключений. Проверено: заголовок генерируется и
  прокидывается (`my-trace-1` эхом).
- **Доп. e2e-ассерты** — новый тест проверяет, что после `create`+`approve` в
  `audit_logs` есть `created`+`approved` (с actor), в `outbox_events` —
  `...created`+`...approved`, и в событиях нет секретов. Итого **e2e 13/13**.
- **LICENSE** — файл MIT (совпадает с `package.json`).
- **Фикс сборки** — убран `incremental` из `tsconfig.json`: он конфликтовал с
  `deleteOutDir` (nest-cli) и приводил к неполному `dist/` (эмитился только
  `main.js`). Теперь `dist/` собирается полностью — важно и для Docker, и для CI.

## 7d. Outbox relay (доставка событий)

Реализован фоновый воркер, который превращает «event-ready» в «события доставляются»:
- `src/outbox/outbox-relay.service.ts` — по расписанию (`@Interval`) вычитывает
  неопубликованные события через `FOR UPDATE SKIP LOCKED` (безопасно для нескольких
  инстансов — без двойной публикации), публикует и проставляет `published_at`.
- `src/outbox/event-publisher.ts` — интерфейс `EventPublisher` + токен + локальная
  реализация `LoggingEventPublisher` (логирует только id+тип, без payload). Замена на
  Kafka/Rabbit/SNS — это смена одного провайдера.
- `ScheduleModule.forRoot()` подключён только в `AppModule` → под e2e интервал спит,
  тест вызывает `drainOnce()` детерминированно.
- Настройки в `.env`: `OUTBOX_RELAY_ENABLED`, `OUTBOX_POLL_INTERVAL_MS`, `OUTBOX_BATCH_SIZE`.
- Проверки: e2e-тест `drainOnce` (2 события → published), живой smoke (relay сам
  проставил `published_at` по интервалу). Итого **e2e 14/14**.

## 8. Что осталось / возможные улучшения

- **Relay/воркер для outbox** — публикация событий в брокер (Kafka/RabbitMQ) и простановка `published_at`. Намеренно оставлено на этап интеграции.
- **Keyset-пагинация** вместо `limit/offset` — при росте объёма.
- **Idempotency-Key для решений** (approve/reject/cancel) — сейчас защита через статус-машину (повтор → 409).
- **Реальный AuthN** — заменить заглушку на проверку токена от gateway (правка одного guard).
- `git init` + публикация репозитория и ссылка в Google Form.

---

## 9. Хронология

- **01.07.2026** — Первичная сборка проекта:
  - каркас (package.json, tsconfig, nest-cli, jest, eslint/prettier);
  - сущности + начальная миграция (approval_requests, audit_logs, outbox_events);
  - AuthGuard (стаб + изоляция workspace + проверка scope);
  - модуль approval (DTO, сервис со статус-машиной, идемпотентностью, транзакциями; контроллер);
  - common (фильтр исключений, redact) + health;
  - Docker + docker-compose + entrypoint;
  - тесты (юнит 9/9, e2e 12/12);
  - README.md, DESIGN.md, CLAUDE.md.
- **01.07.2026** — Усиление Docker: `--ignore-scripts`, OCI-метки; в compose — `no-new-privileges`, `cap_drop ALL`, `read_only` + `tmpfs`, `shm_size`, параметризация ENV, `restart`. Полный стек проверен (app healthy, hardened). Создан данный журнал `WORKLOG.ru.md`.
- **01.07.2026** — Dev-поток и Swagger: `dotenv` для чтения `.env` на хосте; скрипты `db:up`/`db:down`/`dev`; подключён `@nestjs/swagger@^8`, UI на `/docs` со схемой `auth-context` и декораторами на контроллере/DTO. Проверки: build/lint чисто, юнит 9/9, e2e 12/12, `/docs` → 200. Обновлён README.
- **01.07.2026** — Апгрейд всего стека до последних версий: NestJS 11, TypeScript 6, TypeORM 1.0, `@nestjs/swagger` 11, Jest 30, ESLint 10 (flat-config). Правки в `tsconfig.json` (rootDir/strictPropertyInitialization/types), `.eslintrc.js` → `eslint.config.mjs`. Всё пересобрано и проверено (build/lint/9-юнит/12-e2e/migration/docker/`/docs`).
- **01.07.2026** — Финализация: CI (GitHub Actions с Postgres), graceful shutdown, request-id middleware, доп. e2e-ассерты на audit/outbox (e2e 13/13), LICENSE (MIT). Фикс сборки: убран `incremental` (конфликт с `deleteOutDir`). Инициализирован локальный git-репозиторий с первым коммитом (без push).
- **02.07.2026** — Добавлены `ROADMAP.md` (сильные стороны, threat-model, фазовый roadmap) и quick-start для проверяющего в README. Реализован **outbox relay** (P0 из roadmap): фоновый воркер с `FOR UPDATE SKIP LOCKED`, pluggable `EventPublisher`, `@nestjs/schedule`. e2e 14/14.
- **02.07.2026** — Аудит проблем и фиксы: (1) relay больше не спамит ERROR при отсутствии таблиц — один WARN на код `42P01`; (2) `npm run dev` самодостаточен (ждёт healthy БД + миграции); (3) `overrides.multer ^2.2.0` → `npm audit`: **0 уязвимостей** (было 8 high — транзитивный DoS в multer, эндпоинтов загрузки нет); (4) e2e relay-тест дренит до пустоты (устойчив к объёму outbox). build/lint/9-юнит/14-e2e — зелёные.
```
