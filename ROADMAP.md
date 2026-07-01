# Engineering Notes, Security & Roadmap

This document explains **how the service is already made robust**, its **security
posture**, and a **prioritized roadmap** to production. It complements `DESIGN.md`
(data model & boundaries) and is written to be read by an engineer evaluating the
codebase.

---

## 1. What already makes this service strong

These are deliberate decisions, not accidents — each maps to a concrete file.

| Property | How it is guaranteed | Where |
|----------|----------------------|-------|
| **Atomic state + event + audit** | State change, `audit_logs` row and `outbox_events` row are written inside **one** `DataSource.transaction`. They cannot diverge. | `approval.service.ts` (`decide`, `create`) |
| **Concurrency-safe finality** | Decision path takes a `pessimistic_write` row lock, re-checks `FINAL_STATUSES`, then writes. Two racing approvals serialize; the loser gets `409`. | `approval.service.ts` + `enums.ts` |
| **Idempotency at the database** | Partial unique index `(workspace_id, idempotency_key)`. A replay hits `23505` and returns the **original** row — no logic race window. | `approval-request.entity.ts`, migration |
| **Two-layer tenant isolation** | (1) guard: URL `workspace_id` must equal the caller's; (2) every query filters by `workspace_id`. Cross-tenant reads return `404` (existence never leaks). | `auth.guard.ts`, `approval.service.ts` |
| **Secret hygiene in depth** | Whitelist DTOs + `forbidNonWhitelisted` (nothing unexpected enters) → response mapper (only safe fields leave) → `redact()` on logs/events (defense in depth). | `main.ts`, `approval-response.dto.ts`, `redaction.ts` |
| **Schema as code** | Migrations are the single source of truth (`synchronize:false` at runtime; `synchronize` only in e2e for a throwaway schema). | `database/`, `test/test-app.factory.ts` |
| **Reproducible & hardened runtime** | Multi-stage image, non-root user, `tini`, healthcheck; compose adds `cap_drop: ALL`, `no-new-privileges`, `read_only` rootfs. | `Dockerfile`, `docker-compose.yml` |
| **Verifiable** | 9 unit + 13 e2e tests assert the real constraints (isolation, idempotency, 409, audit+outbox rows, no secrets); CI runs them on Postgres. | `test/`, `.github/workflows/ci.yml` |

**Design principle:** push invariants **down to the database** (unique index, row lock,
transaction) instead of trusting application-level checks that have race windows.

---

## 2. Security posture

### 2.1 Threat model (STRIDE-lite) & current controls

| Threat | Vector | Current control | Residual risk / next step |
|--------|--------|-----------------|---------------------------|
| **Cross-tenant data access** | Guessing another workspace's `request_id` | Guard + per-query `workspace_id` filter; `404` on miss | ✅ Covered. Add automated fuzz test over tenant ids |
| **Privilege escalation** | Calling `approve` without rights | Per-route `@RequiredScopes`; `403` on missing scope | Stub trusts header — see 2.2 (real token) |
| **Secret leakage** | Secrets in responses / logs / events | 3-layer whitelist + redaction; opaque `500` | Add log scrubber at transport (pino redact paths) |
| **Injection** | Malicious payload fields | Parameterized queries (TypeORM), `class-validator`, `forbidNonWhitelisted` | ✅ Covered |
| **Replay / duplication** | Retried create/decision | `Idempotency-Key` + unique index | Extend key to decisions (roadmap P1) |
| **DoS** | Flooding endpoints | Body-size limits (Express default) | Add rate limiting + timeouts (roadmap P1) |
| **Tampering / repudiation** | "Who changed what?" disputes | Append-only `audit_logs` with actor + before/after | Add hash-chain / signed audit for non-repudiation (P2) |
| **Supply chain** | Compromised dependency | Pinned versions, `--ignore-scripts` in image build | Add `npm audit`/SBOM/Dependabot in CI (P1) |

### 2.2 The auth stub and its production replacement

The local stub decodes a base64-JSON `X-Auth-Context` header. It is **isolated behind
one seam** (`AuthGuard` → `AuthContext`); controllers and services depend only on the
decoded `AuthContext`. Production hardening, in order:

1. **Verify a real token** (JWT from the gateway): validate signature (JWKS), `exp`,
   `aud`, `iss`; derive `workspaceId`/`userId`/`scopes` from claims. Only `auth.guard.ts`
   changes.
2. **Assigned-reviewer authorization** (domain rule, currently missing): only a user in
   `reviewerUserIds` may `approve`/`reject`. Today any holder of `approval:decide` can.
3. **mTLS / network policy** between internal services; secrets from a vault, never env
   for real credentials.

### 2.3 Hardening backlog (cheap, high signal)

- `helmet` (security headers) + `@nestjs/throttler` (rate limiting) + request timeout.
- `pino` with `redact` paths for structured, secret-safe logs; ship to a log sink.
- CI: `npm audit --audit-level=high`, Dependabot, image scan (Trivy), SBOM (CycloneDX).
- Pin base image by digest; add `read_only` already done — add seccomp profile.

---

## 3. Roadmap (prioritized, phased)

Effort: **S** ≈ hours, **M** ≈ 1–2 days, **L** ≈ 3+ days.

### P0 — completes the current design

**Outbox relay/publisher** (M) — ✅ **SHIPPED** (`src/outbox/outbox-relay.service.ts`,
`event-publisher.ts`). A scheduled worker drains the outbox and publishes events,
turning "event-ready" into "events actually delivered":

```ts
// A poller (or Postgres LISTEN/NOTIFY, or Debezium CDC) drains the outbox.
@Injectable()
export class OutboxRelay {
  // Runs on an interval; SELECT ... FOR UPDATE SKIP LOCKED for safe multi-instance.
  async tick() {
    await this.dataSource.transaction(async (m) => {
      const batch = await m.query(
        `SELECT * FROM outbox_events WHERE published_at IS NULL
           ORDER BY created_at LIMIT 100 FOR UPDATE SKIP LOCKED`,
      );
      for (const e of batch) {
        await this.broker.publish(e.event_type, e.payload); // Kafka/Rabbit/NATS/SNS
        await m.query(`UPDATE outbox_events SET published_at = now() WHERE id = $1`, [e.id]);
      }
    });
  }
}
```

Consumers dedupe on event `id` (at-least-once). `FOR UPDATE SKIP LOCKED` makes it
horizontally scalable without double-publishing.

### P1 — production readiness

| Item | Why | Effort |
|------|-----|--------|
| **Decision idempotency** — accept `Idempotency-Key` on approve/reject/cancel; a replay returns the stored decision instead of `409` | Safe blind retries end-to-end | S |
| **Observability** — `pino` logs (with redact), OpenTelemetry traces (request-id already present), Prometheus `/metrics` | Operable in production | M |
| **Rate limiting + helmet + timeouts** | Basic abuse resistance | S |
| **List filtering & keyset pagination** — `?status=&sourceType=&createdBy=&from=&to=`, cursor instead of `offset` | Scales, better UX | M |
| **Supply-chain in CI** — `npm audit`, Dependabot, Trivy image scan, SBOM | Security signal | S |
| **`ApprovalService` unit tests + a real concurrency test** (2 parallel approves → exactly one `409`) | Proves the lock, not just the happy path | M |

### P2 — domain depth (turns it into real "согласование")

| Item | Why | Effort |
|------|-----|--------|
| **Multi-reviewer decisions & quorum** — separate `approval_decisions` table; request is APPROVED only when *M of N* reviewers approve (policy per request) | Models real review workflows | L |
| **SLA / due dates + reminders** — `dueAt`, escalation events when overdue | Operational value | M |
| **ETag / If-Match** — expose the existing `version` column for optimistic HTTP concurrency | Standards-compliant concurrency | S |
| **Webhooks** — let other services register callback URLs fed from the outbox | Push integration without a broker | M |
| **Signed / hash-chained audit** — tamper-evident trail for non-repudiation | Compliance | M |

### Out of scope (intentionally)
Frontend/SPA, real neighbouring services, media/credentials — excluded by the task.

---

## 4. Clean-code & engineering principles applied

Concrete, not slogans — each is visible in the tree.

- **Single Responsibility / thin layers** — controller (HTTP) → service (use-cases +
  transactions) → entities (persistence). `AuditService`/`OutboxService` are
  transaction-agnostic (they take an `EntityManager`), so they compose without knowing
  who owns the transaction.
- **Dependency inversion at the risky seam** — auth is a swappable guard; the domain
  never sees the header format. Swapping the stub for real JWT touches one file.
- **Make illegal states unrepresentable** — finality enforced by `FINAL_STATUSES` + a DB
  lock; idempotency by a DB constraint. No "check-then-act" race in application code.
- **Fail safe & least privilege** — `forbidNonWhitelisted` (deny unknown input),
  `404` over information disclosure, non-root container, `cap_drop: ALL`.
- **Explicit boundaries** — external entities are opaque ids; DTO mappers form an
  anti-corruption layer between DB rows and public JSON.
- **Tests assert invariants, not implementation** — e2e checks 409/403/404, audit &
  outbox rows, and secret-absence — the actual task constraints.
- **Reproducibility** — migrations as source of truth, pinned deps, multi-stage image,
  CI on a real Postgres.

**North star:** correctness guarantees live in the layer that can actually enforce them
(the database), the application stays thin and testable, and every security boundary
fails closed.
