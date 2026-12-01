import { describe, expect, it } from 'vitest';
import type { Actor } from '../shared/actor.js';
import { actorWith } from '../organizations/index.js';
import { identityQueryAccess } from './queries.js';

const entries: [string, (actor: Actor) => unknown][] = [
  ['listDevices', (actor) => identityQueryAccess.listDevices(actor)],
  ['getDevice', (actor) => identityQueryAccess.getDevice(actor, 'dev_1')],
  ['getProfile', (actor) => identityQueryAccess.getProfile(actor)],
];

describe('identityQueryAccess', () => {
  it('has an entry for every query', () => {
    expect(Object.keys(identityQueryAccess).sort()).toEqual(
      [
        ...entries.map(([name]) => name),
        'getNotificationSettings',
        'getCommunityNotificationSettings',
      ].sort(),
    );
  });

  it.each(entries)('%s opens to a member who holds no permission', (_name, scopeOf) => {
    const james = actorWith({ id: 'ou_james', orgId: 'org_acme' });

    expect(scopeOf(james)).toEqual({ orgId: 'org_acme', viewerId: 'ou_james' });
  });

  it.each(entries)('%s reads as the caller, whatever they hold', (_name, scopeOf) => {
    const sarah = actorWith({ id: 'ou_sarah', orgId: 'org_acme', owner: true });

    expect(scopeOf(sarah)).toEqual({ orgId: 'org_acme', viewerId: 'ou_sarah' });
  });

  it('applies the moderator reason in the org list to whoever moderates a course', () => {
    const james = actorWith({ id: 'ou_james', orgId: 'org_acme' });
    const emma = actorWith({
      id: 'ou_emma',
      orgId: 'org_acme',
      content: { crs_1: ['courses:moderate'] },
    });

    expect(identityQueryAccess.getNotificationSettings(james)).toEqual({
      orgId: 'org_acme',
      viewerId: 'ou_james',
      moderator: false,
    });
    expect(identityQueryAccess.getNotificationSettings(emma).moderator).toBe(true);
  });

  it('applies the moderator reason in a community only to its moderators', () => {
    const emma = actorWith({
      id: 'ou_emma',
      orgId: 'org_acme',
      content: { cmy_1: ['communities:moderate'] },
    });

    const scope = identityQueryAccess.getCommunityNotificationSettings(emma, 'cmy_1');

    expect(scope.moderator).toBe(true);
    expect(scope.communities.moderates).toEqual({ org: false, content: ['cmy_1'] });
    expect(identityQueryAccess.getCommunityNotificationSettings(emma, 'cmy_2').moderator).toBe(
      false,
    );
  });
});
