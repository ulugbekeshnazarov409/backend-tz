import { SetMetadata } from '@nestjs/common';
import { Scope } from './auth.types';

export const REQUIRED_SCOPES = 'required_scopes';

/** Declares which scopes a route handler requires. */
export const RequiredScopes = (...scopes: Scope[]) =>
  SetMetadata(REQUIRED_SCOPES, scopes);
