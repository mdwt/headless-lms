import { describe, expect, it } from 'vitest';
import { ForbiddenError } from '../shared/errors.js';
import type { Actor } from '../shared/actor.js';
import { ResolvedPermissions } from './effective-permissions.js';
import { withImplied } from './permissions.js';
import { organizationsQueryAccess } from './queries.js';
import { actorWith } from './testing.js';

const entries: [string, (actor: Actor) => unknown][] = [
  ['listPeople', (actor) => organizationsQueryAccess.listPeople(actor, { page: 1, pageSize: 20 })],
  ['getPerson', (actor) => organizationsQueryAccess.getPerson(actor, 'ou_james')],
  [
    'listRoleHolders',
    (actor) => organizationsQueryAccess.listRoleHolders(actor, 'crs_1', { page: 1, pageSize: 20 }),
  ],
  ['listRoles', (actor) => organizationsQueryAccess.listRoles(actor, {})],
  ['getRole', (actor) => organizationsQueryAccess.getRole(actor, 'admin')],
];

describe('organizationsQueryAccess', () => {
  it('has an entry for every query', () => {
    expect(Object.keys(organizationsQueryAccess).sort()).toEqual(
      [
        ...entries.map(([name]) => name),
        'getOrganization',
        'listApps',
        'getOrgApp',
        'getOrgNotificationCategories',
      ].sort(),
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

    expect(scopeOf(reader)).toMatchObject({ orgId: 'org_acme', viewerId: 'ou_emma' });
    expect(() => scopeOf(actorWith({ org: ['people:read'] }))).toThrow(ForbiddenError);
  });

  it('listRoles without the grantable filter puts no limit in the scope', () => {
    const reader = actorWith({ id: 'ou_emma', orgId: 'org_acme', org: ['roles:read'] });

    expect(organizationsQueryAccess.listRoles(reader, {})).toEqual({
      orgId: 'org_acme',
      viewerId: 'ou_emma',
      grantable: null,
    });
    expect(organizationsQueryAccess.listRoles(reader, { grantable: false })).toMatchObject({
      grantable: null,
    });
  });

  it('listRoles with the grantable filter needs what createApiKey needs and passes what the caller holds anywhere', () => {
    const james = actorWith({
      id: 'ou_james',
      orgId: 'org_acme',
      org: ['api_keys:write'],
      content: { crs_1: ['courses:write'] },
    });

    expect(organizationsQueryAccess.listRoles(james, { grantable: true })).toEqual({
      orgId: 'org_acme',
      viewerId: 'ou_james',
      grantable: ['api_keys:read', 'api_keys:write', 'courses:read', 'courses:write'],
    });
    expect(() => organizationsQueryAccess.listRoles(james, {})).toThrow(ForbiddenError);
    expect(() =>
      organizationsQueryAccess.listRoles(actorWith({ org: ['people:read'] }), { grantable: true }),
    ).toThrow(ForbiddenError);
    expect(() =>
      organizationsQueryAccess.listRoles(actorWith({ org: ['roles:read'] }), { grantable: true }),
    ).toThrow(ForbiddenError);
    const token: Actor = {
      ...james,
      permissions: new ResolvedPermissions(
        withImplied(['api_keys:write']),
        { key: 'org_role', name: 'Org role', team: true },
        new Map(),
        false,
        true,
      ),
    };
    expect(token.permissions.isToken()).toBe(true);
    expect(() => organizationsQueryAccess.listRoles(token, { grantable: true })).toThrow(
      ForbiddenError,
    );
  });

  it('getOrganization opens to every member of the organization', () => {
    expect(
      organizationsQueryAccess.getOrganization(actorWith({ id: 'ou_emma', orgId: 'org_acme' })),
    ).toEqual({ orgId: 'org_acme', viewerId: 'ou_emma' });
  });

  it('does not open a person through a permission held on one item', () => {
    const instructor = actorWith({ content: { crs_1: ['courses:write', 'progress:read'] } });

    expect(() => organizationsQueryAccess.getPerson(instructor, 'ou_james')).toThrow(
      ForbiddenError,
    );
  });

  it('listApps and getOrgApp need organizations:read', () => {
    const reader = actorWith({ id: 'ou_emma', orgId: 'org_acme', org: ['organizations:read'] });

    expect(organizationsQueryAccess.listApps(reader)).toEqual({
      orgId: 'org_acme',
      viewerId: 'ou_emma',
    });
    expect(organizationsQueryAccess.getOrgApp(reader, 'app_1')).toEqual({
      orgId: 'org_acme',
      viewerId: 'ou_emma',
    });
    expect(() => organizationsQueryAccess.listApps(actorWith())).toThrow(ForbiddenError);
    expect(() => organizationsQueryAccess.getOrgApp(actorWith(), 'app_1')).toThrow(ForbiddenError);
  });

  it('getOrgNotificationCategories needs notification_categories:read', () => {
    const reader = actorWith({
      id: 'ou_emma',
      orgId: 'org_acme',
      org: ['notification_categories:read'],
    });

    expect(organizationsQueryAccess.getOrgNotificationCategories(reader)).toEqual({
      orgId: 'org_acme',
      viewerId: 'ou_emma',
    });
    expect(() => organizationsQueryAccess.getOrgNotificationCategories(actorWith())).toThrow(
      ForbiddenError,
    );
  });
});
