import { describe, expect, it } from 'vitest';
import { ForbiddenError } from '../shared/errors.js';
import type { Actor } from '../shared/actor.js';
import { organizationsQueryAccess } from './queries.js';
import { actorWith } from './testing.js';

const entries: [string, (actor: Actor) => unknown][] = [
  ['listPeople', (actor) => organizationsQueryAccess.listPeople(actor, { page: 1, pageSize: 20 })],
  ['getPerson', (actor) => organizationsQueryAccess.getPerson(actor, 'ou_james')],
  [
    'listRoleHolders',
    (actor) => organizationsQueryAccess.listRoleHolders(actor, 'crs_1', { page: 1, pageSize: 20 }),
  ],
  ['listRoles', (actor) => organizationsQueryAccess.listRoles(actor)],
  ['getRole', (actor) => organizationsQueryAccess.getRole(actor, 'admin')],
];

describe('organizationsQueryAccess', () => {
  it('has an entry for every query', () => {
    expect(Object.keys(organizationsQueryAccess).sort()).toEqual(
      entries.map(([name]) => name).sort(),
    );
  });

  it.each(entries)('%s refuses a caller who holds nothing', (_name, scopeOf) => {
    expect(() => scopeOf(actorWith())).toThrow(ForbiddenError);
  });

  it.each(entries.slice(0, 3))('%s needs people:read', (_name, scopeOf) => {
    const reader = actorWith({ id: 'ou_emma', orgId: 'org_acme', org: ['people:read'] });

    expect(scopeOf(reader)).toEqual({ orgId: 'org_acme', viewerId: 'ou_emma' });
    expect(() => scopeOf(actorWith({ org: ['roles:read'] }))).toThrow(ForbiddenError);
  });

  it.each(entries.slice(3))('%s needs roles:read', (_name, scopeOf) => {
    const reader = actorWith({ id: 'ou_emma', orgId: 'org_acme', org: ['roles:read'] });

    expect(scopeOf(reader)).toEqual({ orgId: 'org_acme', viewerId: 'ou_emma' });
    expect(() => scopeOf(actorWith({ org: ['people:read'] }))).toThrow(ForbiddenError);
  });

  it('does not open a person through a permission held on one item', () => {
    const instructor = actorWith({ content: { crs_1: ['courses:write', 'progress:read'] } });

    expect(() => organizationsQueryAccess.getPerson(instructor, 'ou_james')).toThrow(
      ForbiddenError,
    );
  });
});
