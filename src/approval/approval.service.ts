import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, QueryFailedError } from 'typeorm';
import { ApprovalRequest } from './entities/approval-request.entity';
import {
  ApprovalEventType,
  ApprovalStatus,
  AuditAction,
  FINAL_STATUSES,
} from './enums';
import { AuditService } from '../audit/audit.service';
import { OutboxService } from '../outbox/outbox.service';
import { AuthContext } from '../auth/auth.types';
import { CreateApprovalRequestDto } from './dto/create-approval-request.dto';
import { ListApprovalRequestsDto } from './dto/list-approval-requests.dto';

const AGGREGATE_TYPE = 'approval_request';
const PG_UNIQUE_VIOLATION = '23505';

interface DecisionInput {
  status: ApprovalStatus;
  action: AuditAction;
  eventType: ApprovalEventType;
  comment?: string | null;
  reason?: string | null;
}

@Injectable()
export class ApprovalService {
  private readonly logger = new Logger(ApprovalService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  /**
   * Create a request. Idempotent per (workspace, idempotencyKey): a repeated
   * client request with the same key returns the originally-created row
   * instead of inserting a duplicate.
   */
  async create(
    auth: AuthContext,
    dto: CreateApprovalRequestDto,
    idempotencyKey: string | null,
  ): Promise<ApprovalRequest> {
    try {
      return await this.dataSource.transaction(async (m) => {
        const entity = m.create(ApprovalRequest, {
          workspaceId: auth.workspaceId,
          sourceType: dto.sourceType,
          sourceId: dto.sourceId,
          title: dto.title,
          description: dto.description ?? null,
          reviewerUserIds: dto.reviewerUserIds,
          status: ApprovalStatus.PENDING,
          createdBy: auth.userId,
          idempotencyKey,
        });
        const saved = await m.save(entity);

        await this.audit.record(m, {
          workspaceId: auth.workspaceId,
          requestId: saved.id,
          action: AuditAction.CREATED,
          actorUserId: auth.userId,
          changes: { status: { to: ApprovalStatus.PENDING } },
        });
        await this.outbox.emit(m, {
          workspaceId: auth.workspaceId,
          aggregateType: AGGREGATE_TYPE,
          aggregateId: saved.id,
          eventType: ApprovalEventType.CREATED,
          payload: this.eventPayload(saved),
        });
        return saved;
      });
    } catch (err) {
      const existing = await this.resolveIdempotencyConflict(
        err,
        auth.workspaceId,
        idempotencyKey,
      );
      if (existing) return existing;
      throw err;
    }
  }

  async list(
    auth: AuthContext,
    query: ListApprovalRequestsDto,
  ): Promise<{ items: ApprovalRequest[]; total: number }> {
    const where: Record<string, unknown> = {
      workspaceId: auth.workspaceId,
    };
    if (query.status) where.status = query.status;

    const [items, total] = await this.dataSource
      .getRepository(ApprovalRequest)
      .findAndCount({
        where,
        order: { createdAt: 'DESC' },
        take: query.limit,
        skip: query.offset,
      });
    return { items, total };
  }

  async getOne(auth: AuthContext, id: string): Promise<ApprovalRequest> {
    const entity = await this.dataSource
      .getRepository(ApprovalRequest)
      .findOne({ where: { id, workspaceId: auth.workspaceId } });
    if (!entity) {
      // Same 404 whether the id is unknown or lives in another workspace,
      // so existence never leaks across the workspace boundary.
      throw new NotFoundException('Approval request not found');
    }
    return entity;
  }

  approve(auth: AuthContext, id: string, comment?: string) {
    return this.decide(auth, id, {
      status: ApprovalStatus.APPROVED,
      action: AuditAction.APPROVED,
      eventType: ApprovalEventType.APPROVED,
      comment: comment ?? null,
    });
  }

  reject(auth: AuthContext, id: string, reason: string) {
    return this.decide(auth, id, {
      status: ApprovalStatus.REJECTED,
      action: AuditAction.REJECTED,
      eventType: ApprovalEventType.REJECTED,
      reason,
    });
  }

  cancel(auth: AuthContext, id: string, reason: string) {
    return this.decide(auth, id, {
      status: ApprovalStatus.CANCELLED,
      action: AuditAction.CANCELLED,
      eventType: ApprovalEventType.CANCELLED,
      reason,
    });
  }

  /**
   * Applies a final decision. Locks the row, rejects any transition out of a
   * final state with 409, then writes state + audit + outbox atomically.
   */
  private async decide(
    auth: AuthContext,
    id: string,
    input: DecisionInput,
  ): Promise<ApprovalRequest> {
    return this.dataSource.transaction(async (m: EntityManager) => {
      const entity = await m.findOne(ApprovalRequest, {
        where: { id, workspaceId: auth.workspaceId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!entity) {
        throw new NotFoundException('Approval request not found');
      }
      if (FINAL_STATUSES.has(entity.status)) {
        throw new ConflictException(
          `Request already ${entity.status}; cannot ${input.action}`,
        );
      }

      const from = entity.status;
      entity.status = input.status;
      entity.decidedBy = auth.userId;
      entity.decidedAt = new Date();
      entity.decisionComment = input.comment ?? null;
      entity.decisionReason = input.reason ?? null;
      const saved = await m.save(entity);

      await this.audit.record(m, {
        workspaceId: auth.workspaceId,
        requestId: saved.id,
        action: input.action,
        actorUserId: auth.userId,
        changes: {
          status: { from, to: saved.status },
          ...(input.comment ? { comment: input.comment } : {}),
          ...(input.reason ? { reason: input.reason } : {}),
        },
      });
      await this.outbox.emit(m, {
        workspaceId: auth.workspaceId,
        aggregateType: AGGREGATE_TYPE,
        aggregateId: saved.id,
        eventType: input.eventType,
        payload: this.eventPayload(saved),
      });
      return saved;
    });
  }

  /**
   * If the failure is a unique-violation on the idempotency key, fetch and
   * return the row that already exists. Otherwise return null (caller rethrows).
   */
  private async resolveIdempotencyConflict(
    err: unknown,
    workspaceId: string,
    idempotencyKey: string | null,
  ): Promise<ApprovalRequest | null> {
    if (!idempotencyKey) return null;
    const code = (err as QueryFailedError & { code?: string })?.code;
    const driverCode = (err as { driverError?: { code?: string } })?.driverError
      ?.code;
    if (code !== PG_UNIQUE_VIOLATION && driverCode !== PG_UNIQUE_VIOLATION) {
      return null;
    }
    this.logger.log(
      `Idempotent replay for key in workspace ${workspaceId} — returning existing request`,
    );
    return this.dataSource
      .getRepository(ApprovalRequest)
      .findOne({ where: { workspaceId, idempotencyKey } });
  }

  /** Safe, id-only event payload. No secrets, no raw provider data. */
  private eventPayload(e: ApprovalRequest): Record<string, unknown> {
    return {
      id: e.id,
      workspaceId: e.workspaceId,
      sourceType: e.sourceType,
      sourceId: e.sourceId,
      status: e.status,
      reviewerUserIds: e.reviewerUserIds,
      createdBy: e.createdBy,
      decidedBy: e.decidedBy,
      decidedAt: e.decidedAt ? e.decidedAt.toISOString() : null,
      occurredAt: new Date().toISOString(),
    };
  }
}
