import type { Actor } from '../shared/actor.js';
import type { QueryAccess, QueryScope } from '../shared/queries.js';
import type { ConnectionDetail, ConnectionListItem } from '../types/index.js';

export interface IntegrationsQueries {
  listConnections(scope: QueryScope): Promise<ConnectionListItem[]>;
  getConnection(id: string, scope: QueryScope): Promise<ConnectionDetail>;
}

function readerScope(actor: Actor): QueryScope {
  actor.permissions.require('integrations:read');
  return { orgId: actor.orgId, viewerId: actor.id };
}

export const integrationsQueryAccess: QueryAccess<IntegrationsQueries> = {
  listConnections: readerScope,
  getConnection: readerScope,
};
