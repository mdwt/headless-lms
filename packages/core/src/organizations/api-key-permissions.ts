import type { Actor } from '../shared/actor.js';
import { ForbiddenError } from '../shared/errors.js';
import type { Permission } from '../types/index.js';
import { ALL_PERMISSIONS } from './permissions.js';

export function apiKeyPermissions(actor: Actor): Permission[] {
  actor.permissions.require('api_keys:write');
  if (actor.permissions.isToken()) {
    throw new ForbiddenError('Sign in to create an API key');
  }
  return ALL_PERMISSIONS.filter((permission) => actor.permissions.anywhere(permission));
}
