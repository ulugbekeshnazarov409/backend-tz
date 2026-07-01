import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { REQUIRED_SCOPES } from './scopes.decorator';
import { AuthContext, Scope } from './auth.types';

export const AUTH_HEADER = 'x-auth-context';

/**
 * Local auth stub + authorization enforcement, all in one guard:
 *
 *  1. Decodes the base64 JSON `X-Auth-Context` header into an AuthContext.
 *     Missing / malformed / incomplete  -> 401.
 *  2. Workspace isolation: the `workspace_id` path param MUST equal the
 *     caller's workspace. Cross-workspace access -> 403. This is a hard
 *     boundary in addition to every query being workspace-scoped.
 *  3. Scope check: the caller must hold all scopes the route declares. -> 403.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const auth = this.decode(request.headers[AUTH_HEADER]);
    request.authContext = auth;

    const paramWorkspace = request.params?.workspace_id;
    if (paramWorkspace && paramWorkspace !== auth.workspaceId) {
      // Do not leak whether the resource exists in the other workspace.
      throw new ForbiddenException('Workspace mismatch');
    }

    const required =
      this.reflector.getAllAndOverride<Scope[]>(REQUIRED_SCOPES, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];
    const missing = required.filter((s) => !auth.scopes.includes(s));
    if (missing.length > 0) {
      throw new ForbiddenException(`Missing scope(s): ${missing.join(', ')}`);
    }

    return true;
  }

  private decode(raw: unknown): AuthContext {
    if (typeof raw !== 'string' || raw.length === 0) {
      throw new UnauthorizedException('Missing X-Auth-Context header');
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(raw, 'base64').toString('utf8'));
    } catch {
      throw new UnauthorizedException('Malformed X-Auth-Context header');
    }

    const ctx = parsed as Partial<AuthContext>;
    if (
      !ctx ||
      typeof ctx.workspaceId !== 'string' ||
      typeof ctx.userId !== 'string' ||
      !Array.isArray(ctx.scopes) ||
      !ctx.scopes.every((s) => typeof s === 'string')
    ) {
      throw new UnauthorizedException('Invalid X-Auth-Context payload');
    }

    return {
      workspaceId: ctx.workspaceId,
      userId: ctx.userId,
      scopes: ctx.scopes as Scope[],
    };
  }
}
