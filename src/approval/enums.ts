export enum SourceType {
  PUBLICATION = 'publication',
  SCENARIO = 'scenario',
  EDIT = 'edit',
  EXTERNAL = 'external',
}

export enum ApprovalStatus {
  PENDING = 'pending',
  APPROVED = 'approved',
  REJECTED = 'rejected',
  CANCELLED = 'cancelled',
}

export const FINAL_STATUSES: ReadonlySet<ApprovalStatus> = new Set([
  ApprovalStatus.APPROVED,
  ApprovalStatus.REJECTED,
  ApprovalStatus.CANCELLED,
]);

export enum AuditAction {
  CREATED = 'created',
  APPROVED = 'approved',
  REJECTED = 'rejected',
  CANCELLED = 'cancelled',
}

export enum ApprovalEventType {
  CREATED = 'approval_request.created',
  APPROVED = 'approval_request.approved',
  REJECTED = 'approval_request.rejected',
  CANCELLED = 'approval_request.cancelled',
}
