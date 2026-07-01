import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { AuthContext } from './auth.types';

/** Injects the decoded AuthContext attached by AuthGuard. */
export const CurrentAuth = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthContext => {
    const request = ctx.switchToHttp().getRequest();
    return request.authContext;
  },
);
