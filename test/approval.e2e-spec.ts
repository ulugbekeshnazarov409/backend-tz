import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { createTestApp } from './test-app.factory';
import { OutboxRelayService } from '../src/outbox/outbox-relay.service';

const authHeader = (
  workspaceId: string,
  userId: string,
  scopes: string[],
): string =>
  Buffer.from(JSON.stringify({ workspaceId, userId, scopes })).toString(
    'base64',
  );

const ALL_SCOPES = [
  'approval:read',
  'approval:create',
  'approval:decide',
  'approval:cancel',
];

const WS = 'ws_1';
const base = `/api/v1/workspaces/${WS}/approval-requests`;

const samplePayload = {
  sourceType: 'publication',
  sourceId: 'pub_123',
  title: 'Instagram reel draft',
  description: 'Needs final approval',
  reviewerUserIds: ['usr_1', 'usr_2'],
};

describe('Approval requests (e2e)', () => {
  let app: INestApplication;
  const auth = authHeader(WS, 'usr_admin', ALL_SCOPES);

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  it('health and readiness-independent create flow', async () => {
    const res = await http()
      .post(base)
      .set('X-Auth-Context', auth)
      .send(samplePayload)
      .expect(201);

    expect(res.body.id).toBeDefined();
    expect(res.body.status).toBe('pending');
    expect(res.body.workspaceId).toBe(WS);
    // No secret-ish fields leak into responses.
    expect(JSON.stringify(res.body)).not.toMatch(/token|email|signedUrl/i);
  });

  it('rejects unknown fields (secret smuggling) with 400', async () => {
    await http()
      .post(base)
      .set('X-Auth-Context', auth)
      .send({ ...samplePayload, providerToken: 'secret' })
      .expect(400);
  });

  it('is idempotent for a repeated Idempotency-Key', async () => {
    const key = 'idem-123';
    const first = await http()
      .post(base)
      .set('X-Auth-Context', auth)
      .set('Idempotency-Key', key)
      .send(samplePayload)
      .expect(201);
    const second = await http()
      .post(base)
      .set('X-Auth-Context', auth)
      .set('Idempotency-Key', key)
      .send(samplePayload)
      .expect(201);

    expect(second.body.id).toBe(first.body.id);
  });

  it('lists only the caller workspace and gets one', async () => {
    const created = await http()
      .post(base)
      .set('X-Auth-Context', auth)
      .send(samplePayload)
      .expect(201);

    const list = await http().get(base).set('X-Auth-Context', auth).expect(200);
    expect(list.body.items.every((i: any) => i.workspaceId === WS)).toBe(true);

    const one = await http()
      .get(`${base}/${created.body.id}`)
      .set('X-Auth-Context', auth)
      .expect(200);
    expect(one.body.id).toBe(created.body.id);
  });

  it('does not expose another workspace data (403 on cross-workspace)', async () => {
    const created = await http()
      .post(base)
      .set('X-Auth-Context', auth)
      .send(samplePayload)
      .expect(201);

    // Caller authed for ws_2 hitting ws_1 path -> 403.
    const otherAuth = authHeader('ws_2', 'usr_x', ALL_SCOPES);
    await http()
      .get(`${base}/${created.body.id}`)
      .set('X-Auth-Context', otherAuth)
      .expect(403);
  });

  it('approves a pending request', async () => {
    const created = await http()
      .post(base)
      .set('X-Auth-Context', auth)
      .send(samplePayload)
      .expect(201);

    const approved = await http()
      .post(`${base}/${created.body.id}/approve`)
      .set('X-Auth-Context', auth)
      .send({ comment: 'Approved' })
      .expect(200);
    expect(approved.body.status).toBe('approved');
    expect(approved.body.decidedBy).toBe('usr_admin');
  });

  it('writes audit trail + outbox events in the same flow, with no secrets', async () => {
    const created = await http()
      .post(base)
      .set('X-Auth-Context', auth)
      .send(samplePayload)
      .expect(201);
    const id = created.body.id;

    await http()
      .post(`${base}/${id}/approve`)
      .set('X-Auth-Context', auth)
      .send({ comment: 'Approved' })
      .expect(200);

    const ds = app.get(DataSource);

    // Audit trail: one row per successful change, with the acting user.
    const audits = await ds.query(
      `SELECT action, actor_user_id FROM audit_logs
         WHERE request_id = $1 AND workspace_id = $2 ORDER BY created_at`,
      [id, WS],
    );
    expect(audits.map((a: any) => a.action)).toEqual(['created', 'approved']);
    expect(audits.every((a: any) => a.actor_user_id === 'usr_admin')).toBe(
      true,
    );

    // Outbox: one event per change, id-only payload, no secrets.
    const events = await ds.query(
      `SELECT event_type, payload FROM outbox_events
         WHERE aggregate_id = $1 AND workspace_id = $2 ORDER BY created_at`,
      [id, WS],
    );
    expect(events.map((e: any) => e.event_type)).toEqual([
      'approval_request.created',
      'approval_request.approved',
    ]);
    expect(JSON.stringify(events)).not.toMatch(
      /token|email|signedurl|storagekey|provider_url|password|secret/i,
    );
  });

  it('rejects a pending request', async () => {
    const created = await http()
      .post(base)
      .set('X-Auth-Context', auth)
      .send(samplePayload)
      .expect(201);

    const rejected = await http()
      .post(`${base}/${created.body.id}/reject`)
      .set('X-Auth-Context', auth)
      .send({ reason: 'Brand tone is wrong' })
      .expect(200);
    expect(rejected.body.status).toBe('rejected');
  });

  it('cancels a pending request', async () => {
    const created = await http()
      .post(base)
      .set('X-Auth-Context', auth)
      .send(samplePayload)
      .expect(201);

    const cancelled = await http()
      .post(`${base}/${created.body.id}/cancel`)
      .set('X-Auth-Context', auth)
      .send({ reason: 'Draft was removed' })
      .expect(200);
    expect(cancelled.body.status).toBe('cancelled');
  });

  it('forbids a second final decision (409)', async () => {
    const created = await http()
      .post(base)
      .set('X-Auth-Context', auth)
      .send(samplePayload)
      .expect(201);

    await http()
      .post(`${base}/${created.body.id}/approve`)
      .set('X-Auth-Context', auth)
      .send({ comment: 'ok' })
      .expect(200);

    // Second decision on a final request -> 409, state unchanged.
    await http()
      .post(`${base}/${created.body.id}/reject`)
      .set('X-Auth-Context', auth)
      .send({ reason: 'too late' })
      .expect(409);
  });

  it('enforces scopes: read-only caller cannot create (403)', async () => {
    const readOnly = authHeader(WS, 'usr_ro', ['approval:read']);
    await http()
      .post(base)
      .set('X-Auth-Context', readOnly)
      .send(samplePayload)
      .expect(403);
  });

  it('requires auth: no header -> 401', async () => {
    await http().get(base).expect(401);
  });

  it('validates decision bodies: reject without reason -> 400', async () => {
    const created = await http()
      .post(base)
      .set('X-Auth-Context', auth)
      .send(samplePayload)
      .expect(201);

    await http()
      .post(`${base}/${created.body.id}/reject`)
      .set('X-Auth-Context', auth)
      .send({})
      .expect(400);
  });

  it('outbox relay drains unpublished events (drainOnce)', async () => {
    const relay = app.get(OutboxRelayService);
    const ds = app.get(DataSource);

    const created = await http()
      .post(base)
      .set('X-Auth-Context', auth)
      .send(samplePayload)
      .expect(201);
    const id = created.body.id;
    await http()
      .post(`${base}/${id}/approve`)
      .set('X-Auth-Context', auth)
      .send({ comment: 'Approved' })
      .expect(200);

    const unpublished = async (): Promise<number> => {
      const r = await ds.query(
        `SELECT count(*)::int AS c FROM outbox_events
           WHERE aggregate_id = $1 AND published_at IS NULL`,
        [id],
      );
      return r[0].c;
    };

    expect(await unpublished()).toBe(2); // created + approved

    // Drain until empty so the assertion is robust regardless of how many other
    // events the suite left in the outbox (batch size is bounded).
    let total = 0;
    let n: number;
    do {
      n = await relay.drainOnce();
      total += n;
    } while (n > 0);

    expect(total).toBeGreaterThanOrEqual(2);
    expect(await unpublished()).toBe(0); // this aggregate's events published
  });
});
