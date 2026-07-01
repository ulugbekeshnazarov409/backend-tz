# DESIGN

## Scope & boundaries

`approval-service` owns exactly one thing: the lifecycle of an **approval request**
and the record of its final decision. Everything else — publications, scenarios,
edits, materials, users, workspaces — belongs to other services and enters this
one only as **opaque string identifiers**. There are no foreign keys to, or
network calls into, those services. This keeps the service independently
deployable and testable, and means it never holds media, credentials, or
provider data.

The service is multi-tenant by `workspace_id`. A workspace is a hard isolation
boundary (see below).

## Data model

Three tables, all Postgres.

### `approval_requests` (aggregate root)

| Column | Notes |
|--------|-------|
| `id` (uuid, PK) | server-generated |
| `workspace_id` | tenant key; every query filters on it |
| `source_type` | `publication` \| `scenario` \| `edit` \| `external` |
| `source_id` | external id, opaque |
| `title`, `description` | human text |
| `reviewer_user_ids` (jsonb) | external user ids |
| `status` | `pending` → `approved` \| `rejected` \| `cancelled` |
| `created_by` | actor from auth context |
| `decided_by`, `decided_at` | set on final decision |
| `decision_comment` | approve comment |
| `decision_reason` | reject / cancel reason |
| `idempotency_key` | nullable; unique per workspace |
| `version` | optimistic-lock counter (`@VersionColumn`) |
| `created_at`, `updated_at` | timestamps |

Indexes:
- **`uq_approval_ws_idempotency`** — partial unique `(workspace_id, idempotency_key) WHERE idempotency_key IS NOT NULL`. Backs idempotency.
- **`ix_approval_ws_created`** — `(workspace_id, created_at)` for newest-first listing.

### `audit_logs` (append-only)

`id, workspace_id, request_id, action, actor_user_id, changes(jsonb), created_at`.
One row per successful state change — the "who did what" trail. `changes` holds a
redacted before/after snapshot (e.g. `{ "status": { "from": "pending", "to": "approved" } }`).

### `outbox_events` (transactional outbox)

`id, workspace_id, aggregate_type, aggregate_id, event_type, payload(jsonb), created_at, published_at`.
One row per domain event, written **in the same transaction** as the change.
Partial index on `published_at IS NULL` lets a future relay poll cheaply.

## State machine

```
                approve ─► approved  (final)
pending ────────reject  ─► rejected  (final)
                cancel  ─► cancelled (final)
```

`pending` is the only non-final state. Every decision path:

1. Opens a transaction and loads the row `FOR UPDATE` (`pessimistic_write`).
2. If the current status is already final → **409 Conflict**, nothing changes.
   This guarantees a request never moves from one final state to another.
3. Otherwise updates status + decision fields, writes the audit row and the
   outbox event, and commits — all atomically.

The pessimistic lock plus the `@VersionColumn` make concurrent decisions safe:
two simultaneous approvals serialise; the loser sees a final state and gets 409.

## Handling repeats (idempotency)

Create is made idempotent with a client-supplied **`Idempotency-Key`** header:

- The key is stored on the row; `(workspace_id, idempotency_key)` is unique.
- A concurrent/repeated create with the same key hits the unique constraint
  (`23505`); the service catches it and returns the **originally created**
  request. Callers therefore get the same resource for the same key, never a
  duplicate — safe against client retries and at-least-once delivery.

Decisions are idempotent-by-outcome through the state machine: replaying a
decision on an already-final request yields 409 rather than a second effect.

## Events / integration

The service is "event-ready" via the **outbox pattern** rather than a live
broker, so it has zero external infra dependencies today but a clean upgrade path:

- Event types: `approval_request.created | approved | rejected | cancelled`.
- Payloads are id-only and safe (`id, workspaceId, sourceType, sourceId, status,
  reviewerUserIds, createdBy, decidedBy, decidedAt, occurredAt`).
- Because the event and the state change share a transaction, they can never
  diverge (no "changed but didn't emit" or vice-versa).
- To integrate, add a relay that polls `outbox_events WHERE published_at IS NULL`,
  publishes to Kafka/Rabbit/SNS, and stamps `published_at`. Consumers get
  at-least-once delivery and dedupe on event `id`.

## Security / secret hygiene

Constraint: no secrets, tokens, emails, storage keys, signed URLs, provider URLs
or raw provider payloads may appear in responses, logs, or events.

- **By construction:** the domain model only stores ids and human text. There is
  nowhere for a secret to live.
- **Input:** global `ValidationPipe` with `whitelist` + `forbidNonWhitelisted`
  strips/rejects any unexpected field, so secret-bearing extras never enter.
- **Output:** responses are built through an explicit `ApprovalResponseDto`
  mapper (whitelist), never by serialising entities directly.
- **Logs & events:** a `redact()` pass masks any value whose key looks sensitive
  (`token`, `email`, `signed_url`, `storage_key`, `password`, …) as a
  defence-in-depth net; the exception filter never returns stack traces or driver
  errors to clients (500s are opaque).

## Auth

A deliberately thin stub for local running: a base64-JSON `X-Auth-Context` header
carrying `workspaceId`, `userId`, and `scopes`. `AuthGuard` decodes it, enforces
the workspace-isolation check (URL workspace must equal the context workspace),
and enforces per-route scopes. In production this guard would be swapped for one
that validates a real token from the gateway — controllers and services are
unchanged because they only depend on the decoded `AuthContext`.

## Workspace isolation

Two independent layers:

1. **Boundary check** in `AuthGuard`: URL `workspace_id` must equal the caller's
   workspace, else 403.
2. **Data scoping**: every read/write filters by `workspace_id`. `GET /{id}` for
   a foreign or unknown id returns the **same 404**, so existence never leaks
   across tenants.

## Known trade-offs / omissions

- **Outbox relay is shipped** (`src/outbox/outbox-relay.service.ts`): a scheduled
  poller drains unpublished events with `FOR UPDATE SKIP LOCKED` and hands them to a
  pluggable `EventPublisher` (local impl just logs id+type). A real broker
  (Kafka/Rabbit/SNS) is a one-provider swap; consumers dedupe on event id.
- **No list cursor pagination.** `limit`/`offset` is adequate at expected volume;
  a keyset cursor would be the scale-up.
- **Decision endpoints aren't keyed by `Idempotency-Key`.** They rely on the
  final-state guard instead; adding a key would make blind retries return the
  stored decision rather than 409.
- **`synchronize` is used only in e2e** for a fast clean schema; runtime always
  uses migrations.
- **AuthN is a stub** by design — no signature/expiry. Swapping it is a single
  guard change.
- **Single Postgres, no read replicas / caching.** Fine for this scope.
