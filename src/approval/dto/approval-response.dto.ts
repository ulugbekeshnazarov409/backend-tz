import { ApiProperty } from '@nestjs/swagger';
import { ApprovalRequest } from '../entities/approval-request.entity';
import { ApprovalStatus, SourceType } from '../enums';

/**
 * Explicit public shape. Building responses through this mapper (rather than
 * returning entities directly) guarantees only whitelisted, non-secret fields
 * are ever serialized — even if the entity grows internal columns later.
 */
export class ApprovalResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  workspaceId: string;

  @ApiProperty({ enum: SourceType })
  sourceType: SourceType;

  @ApiProperty()
  sourceId: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ nullable: true, type: String })
  description: string | null;

  @ApiProperty({ type: [String] })
  reviewerUserIds: string[];

  @ApiProperty({ enum: ApprovalStatus })
  status: ApprovalStatus;

  @ApiProperty()
  createdBy: string;

  @ApiProperty({ nullable: true, type: String })
  decidedBy: string | null;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  decidedAt: string | null;

  @ApiProperty({ nullable: true, type: String })
  decisionComment: string | null;

  @ApiProperty({ nullable: true, type: String })
  decisionReason: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt: string;

  static from(e: ApprovalRequest): ApprovalResponseDto {
    return {
      id: e.id,
      workspaceId: e.workspaceId,
      sourceType: e.sourceType,
      sourceId: e.sourceId,
      title: e.title,
      description: e.description,
      reviewerUserIds: e.reviewerUserIds ?? [],
      status: e.status,
      createdBy: e.createdBy,
      decidedBy: e.decidedBy,
      decidedAt: e.decidedAt ? e.decidedAt.toISOString() : null,
      decisionComment: e.decisionComment,
      decisionReason: e.decisionReason,
      createdAt: e.createdAt.toISOString(),
      updatedAt: e.updatedAt.toISOString(),
    };
  }
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}
