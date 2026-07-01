import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import { ApprovalStatus, SourceType } from '../enums';

/**
 * An approval request scoped to a single workspace.
 *
 * NOTE on secrets: only external identifiers and human-authored text
 * (title/description/comment/reason) are stored here. No tokens, emails,
 * storage keys, signed URLs or raw provider payloads ever land in this table.
 */
@Entity('approval_requests')
// Enforces client-request idempotency: a repeated (workspace, key) is a no-op.
@Index('uq_approval_ws_idempotency', ['workspaceId', 'idempotencyKey'], {
  unique: true,
  where: '"idempotency_key" IS NOT NULL',
})
// Primary listing access pattern: newest-first within a workspace.
@Index('ix_approval_ws_created', ['workspaceId', 'createdAt'])
export class ApprovalRequest {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'workspace_id', type: 'varchar', length: 128 })
  workspaceId: string;

  @Column({ name: 'source_type', type: 'varchar', length: 32 })
  sourceType: SourceType;

  @Column({ name: 'source_id', type: 'varchar', length: 256 })
  sourceId: string;

  @Column({ type: 'varchar', length: 512 })
  title: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({ name: 'reviewer_user_ids', type: 'jsonb', default: () => "'[]'" })
  reviewerUserIds: string[];

  @Column({
    type: 'varchar',
    length: 16,
    default: ApprovalStatus.PENDING,
  })
  status: ApprovalStatus;

  @Column({ name: 'created_by', type: 'varchar', length: 128 })
  createdBy: string;

  @Column({ name: 'decided_by', type: 'varchar', length: 128, nullable: true })
  decidedBy: string | null;

  @Column({ name: 'decided_at', type: 'timestamptz', nullable: true })
  decidedAt: Date | null;

  /** Approve comment. Reject/Cancel reason lives in decisionReason. */
  @Column({ name: 'decision_comment', type: 'text', nullable: true })
  decisionComment: string | null;

  @Column({ name: 'decision_reason', type: 'text', nullable: true })
  decisionReason: string | null;

  @Column({
    name: 'idempotency_key',
    type: 'varchar',
    length: 256,
    nullable: true,
  })
  idempotencyKey: string | null;

  @VersionColumn()
  version: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
