import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { AuditAction } from '../approval/enums';

/**
 * Append-only trail: who did what to which request, and the resulting change.
 * `changes` holds a redacted before/after snapshot — never secrets.
 */
@Entity('audit_logs')
@Index('ix_audit_ws_request', ['workspaceId', 'requestId'])
export class AuditLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'workspace_id', type: 'varchar', length: 128 })
  workspaceId: string;

  @Column({ name: 'request_id', type: 'uuid' })
  requestId: string;

  @Column({ type: 'varchar', length: 32 })
  action: AuditAction;

  @Column({ name: 'actor_user_id', type: 'varchar', length: 128 })
  actorUserId: string;

  @Column({ type: 'jsonb', nullable: true })
  changes: Record<string, unknown> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
