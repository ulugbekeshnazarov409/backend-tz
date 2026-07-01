/** Fine-grained actions the caller may be authorized for. */
export enum Scope {
  READ = 'approval:read',
  CREATE = 'approval:create',
  DECIDE = 'approval:decide',
  CANCEL = 'approval:cancel',
}

/**
 * Decoded auth context. In production this would come from a real identity
 * provider / gateway; locally it is a base64-encoded JSON header (see README).
 * Carries only ids and scopes — no email, tokens or other secrets.
 */
export interface AuthContext {
  workspaceId: string;
  userId: string;
  scopes: Scope[];
}
