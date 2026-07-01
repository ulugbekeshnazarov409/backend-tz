import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  EVENT_PUBLISHER,
  EventPublisher,
  PublishableEvent,
} from './event-publisher';

// Read at load time so the @Interval literal is static; overridable via env.
const POLL_INTERVAL_MS = Number(process.env.OUTBOX_POLL_INTERVAL_MS ?? 5000);
const BATCH_SIZE = Number(process.env.OUTBOX_BATCH_SIZE ?? 100);
const ENABLED = process.env.OUTBOX_RELAY_ENABLED !== 'false';

interface OutboxRow {
  id: string;
  workspace_id: string;
  aggregate_type: string;
  aggregate_id: string;
  event_type: string;
  payload: Record<string, unknown>;
}

/**
 * Drains the transactional outbox and publishes events. This is what turns
 * "event-ready" into "events delivered".
 *
 * Concurrency: rows are claimed with `FOR UPDATE SKIP LOCKED` inside a
 * transaction, so multiple instances can run the relay without ever
 * double-publishing an event. Delivery is at-least-once; consumers dedupe on
 * event id.
 */
@Injectable()
export class OutboxRelayService {
  private readonly logger = new Logger(OutboxRelayService.name);
  private running = false;
  private schemaWarned = false;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(EVENT_PUBLISHER) private readonly publisher: EventPublisher,
  ) {}

  @Interval('outbox-relay', POLL_INTERVAL_MS)
  async handleInterval(): Promise<void> {
    if (!ENABLED || this.running) return;
    this.running = true;
    try {
      const n = await this.drainOnce();
      if (n > 0) this.logger.debug(`relayed ${n} event(s)`);
      this.schemaWarned = false;
    } catch (err) {
      // Never throw out of a scheduler tick; failed rows stay unpublished and
      // are retried on the next tick.
      const code =
        (err as { code?: string; driverError?: { code?: string } })?.code ??
        (err as { driverError?: { code?: string } })?.driverError?.code;
      if (code === '42P01') {
        // Table missing (migrations not applied yet) — warn once, then stay
        // quiet instead of spamming an error every tick.
        if (!this.schemaWarned) {
          this.schemaWarned = true;
          this.logger.warn(
            'outbox_events not found — run "npm run migration:run". Relay idle until then.',
          );
        }
        return;
      }
      this.logger.error(
        `relay tick failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.running = false;
    }
  }

  /**
   * Claims and publishes up to one batch of unpublished events. Returns the
   * number published. Public so it can be driven deterministically in tests.
   */
  async drainOnce(batchSize = BATCH_SIZE): Promise<number> {
    return this.dataSource.transaction(async (m) => {
      const rows: OutboxRow[] = await m.query(
        `SELECT id, workspace_id, aggregate_type, aggregate_id, event_type, payload
           FROM outbox_events
          WHERE published_at IS NULL
          ORDER BY created_at ASC
          LIMIT $1
          FOR UPDATE SKIP LOCKED`,
        [batchSize],
      );
      if (rows.length === 0) return 0;

      for (const row of rows) {
        const event: PublishableEvent = {
          id: row.id,
          workspaceId: row.workspace_id,
          aggregateType: row.aggregate_type,
          aggregateId: row.aggregate_id,
          eventType: row.event_type,
          payload: row.payload,
        };
        await this.publisher.publish(event);
      }

      await m.query(
        `UPDATE outbox_events SET published_at = now() WHERE id = ANY($1)`,
        [rows.map((r) => r.id)],
      );
      return rows.length;
    });
  }
}
