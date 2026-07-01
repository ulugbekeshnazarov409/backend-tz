import { Global, Module } from '@nestjs/common';
import { AuthGuard } from './auth.guard';

/**
 * AuthGuard is applied per-controller (see ApprovalController) rather than
 * globally, so that /health and /ready stay open for probes.
 */
@Global()
@Module({
  providers: [AuthGuard],
  exports: [AuthGuard],
})
export class AuthModule {}
