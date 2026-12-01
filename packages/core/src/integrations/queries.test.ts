import { describe, expect, it } from 'vitest';
import { ForbiddenError } from '../shared/errors.js';
import type { Actor } from '../shared/actor.js';
import { actorWith } from '../organizations/index.js';
import { integrationsQueryAccess } from './queries.js';

const entries: [string, (actor: Actor) => unknown][] = [
  ['listConnections', (actor) => integrationsQueryAccess.listConnections(actor)],
  ['getConnection', (actor) => integrationsQueryAccess.getConnection(actor, 'con_1')],
];

describe('integrationsQueryAccess', () => {
  it('has an entry for every query', () => {
    expect(Object.keys(integrationsQueryAccess).sort()).toEqual(
      entries.map(([name]) => name).sort(),
    );
  });

  it.each(entries)('%s refuses a caller who holds nothing', (_name, scopeOf) => {
    expect(() => scopeOf(actorWith())).toThrow(ForbiddenError);
  });

  it.each(entries)('%s needs integrations:read', (_name, scopeOf) => {
    const reader = actorWith({ id: 'ou_emma', orgId: 'org_acme', org: ['integrations:read'] });

    expect(scopeOf(reader)).toEqual({ orgId: 'org_acme', viewerId: 'ou_emma' });
    expect(() => scopeOf(actorWith({ org: ['automations:read'] }))).toThrow(ForbiddenError);
  });

  it.each(entries)('%s opens to a caller who may write integrations', (_name, scopeOf) => {
    const writer = actorWith({ id: 'ou_sarah', orgId: 'org_acme', org: ['integrations:write'] });

    expect(scopeOf(writer)).toEqual({ orgId: 'org_acme', viewerId: 'ou_sarah' });
  });

  it('does not open connections through a permission held on one course', () => {
    const instructor = actorWith({ content: { crs_1: ['courses:write', 'progress:read'] } });

    expect(() => integrationsQueryAccess.listConnections(instructor)).toThrow(ForbiddenError);
  });
});
