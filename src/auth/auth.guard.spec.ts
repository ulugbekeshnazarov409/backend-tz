import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard, AUTH_HEADER } from './auth.guard';
import { Scope } from './auth.types';
import { REQUIRED_SCOPES } from './scopes.decorator';

const encode = (obj: unknown) =>
  Buffer.from(JSON.stringify(obj)).toString('base64');

function makeContext(
  headers: Record<string, unknown>,
  params: Record<string, string>,
  requiredScopes?: Scope[],
): { ctx: ExecutionContext; request: any } {
  const request: any = { headers, params };
  const ctx = {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => 'handler',
    getClass: () => 'class',
  } as unknown as ExecutionContext;
  const reflector = new Reflector();
  jest
    .spyOn(reflector, 'getAllAndOverride')
    .mockImplementation((key) =>
      key === REQUIRED_SCOPES ? requiredScopes : undefined,
    );
  (ctx as any).__reflector = reflector;
  return { ctx, request };
}

function guardFor(requiredScopes?: Scope[]) {
  const reflector = new Reflector();
  jest
    .spyOn(reflector, 'getAllAndOverride')
    .mockReturnValue(requiredScopes as any);
  return new AuthGuard(reflector);
}

const validAuth = {
  workspaceId: 'ws_1',
  userId: 'usr_1',
  scopes: [Scope.READ, Scope.CREATE],
};

describe('AuthGuard', () => {
  afterEach(() => jest.restoreAllMocks());

  it('rejects a missing auth header with 401', () => {
    const guard = guardFor([]);
    const { ctx } = makeContext({}, { workspace_id: 'ws_1' });
    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });

  it('rejects a malformed (non-base64-json) header with 401', () => {
    const guard = guardFor([]);
    const { ctx } = makeContext(
      { [AUTH_HEADER]: 'not-valid-base64-json!!!' },
      { workspace_id: 'ws_1' },
    );
    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });

  it('rejects an incomplete payload with 401', () => {
    const guard = guardFor([]);
    const { ctx } = makeContext(
      { [AUTH_HEADER]: encode({ workspaceId: 'ws_1' }) },
      { workspace_id: 'ws_1' },
    );
    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });

  it('rejects cross-workspace access with 403', () => {
    const guard = guardFor([]);
    const { ctx } = makeContext(
      { [AUTH_HEADER]: encode(validAuth) },
      { workspace_id: 'ws_OTHER' },
    );
    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  it('rejects when a required scope is missing with 403', () => {
    const guard = guardFor([Scope.DECIDE]);
    const { ctx } = makeContext(
      { [AUTH_HEADER]: encode(validAuth) },
      { workspace_id: 'ws_1' },
    );
    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  it('allows a matching workspace with sufficient scopes and attaches context', () => {
    const guard = guardFor([Scope.CREATE]);
    const { ctx, request } = makeContext(
      { [AUTH_HEADER]: encode(validAuth) },
      { workspace_id: 'ws_1' },
    );
    expect(guard.canActivate(ctx)).toBe(true);
    expect(request.authContext).toEqual(validAuth);
  });
});
