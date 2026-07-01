import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { AuditLog } from './audit-log.entity';
import { AuditAction } from '../approval/enums';

export interface AuditInput {
  workspaceId: string;
  requestId: string;
  action: AuditAction;
  actorUserId: string;
  changes?: Record<string, unknown> | null;
}

@Injectable()
export class AuditService {
  /**
   * Records an audit entry using the provided transactional manager, so the
   * trail is committed atomically with the state change it describes.
   */
  async record(manager: EntityManager, input: AuditInput): Promise<void> {
    const log = manager.create(AuditLog, {
      workspaceId: input.workspaceId,
      requestId: input.requestId,
      action: input.action,
      actorUserId: input.actorUserId,
      changes: input.changes ?? null,
    });
    await manager.save(log);
  }
}
