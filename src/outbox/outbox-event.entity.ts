import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * Transactional outbox. Each state change writes an event row in the SAME
 * DB transaction, so events and state never diverge. A future relay/poller
 * publishes unpublished rows to a broker and stamps publishedAt.
 *
 * `payload` is redacted by construction: only ids + safe fields.
 */
@Entity('outbox_events')
@Index('ix_outbox_unpublished', ['publishedAt'], {
  where: '"published_at" IS NULL',
})
export class OutboxEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'workspace_id', type: 'varchar', length: 128 })
  workspaceId: string;

  @Column({ name: 'aggregate_type', type: 'varchar', length: 64 })
  aggregateType: string;

  @Column({ name: 'aggregate_id', type: 'uuid' })
  aggregateId: string;

  @Column({ name: 'event_type', type: 'varchar', length: 64 })
  eventType: string;

  @Column({ type: 'jsonb' })
  payload: Record<string, unknown>;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'published_at', type: 'timestamptz', nullable: true })
  publishedAt: Date | null;
}
