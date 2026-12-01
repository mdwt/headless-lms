import { describe, expect, it } from 'vitest';
import { ForbiddenError } from '../shared/errors.js';
import type { Actor } from '../shared/actor.js';
import { actorWith } from '../organizations/index.js';
import { automationsQueryAccess } from './queries.js';

const entries: [string, (actor: Actor) => unknown][] = [
  [
    'listAutomations',
    (actor) => automationsQueryAccess.listAutomations(actor, { page: 1, pageSize: 20 }),
  ],
  ['getAutomation', (actor) => automationsQueryAccess.getAutomation(actor, 'atm_1')],
  [
    'listWebhooks',
    (actor) => automationsQueryAccess.listWebhooks(actor, { page: 1, pageSize: 20 }),
  ],
  ['getWebhook', (actor) => automationsQueryAccess.getWebhook(actor, 'atm_2')],
  [
    'listAutomationRuns',
    (actor) => automationsQueryAccess.listAutomationRuns(actor, 'atm_1', { page: 1, pageSize: 20 }),
  ],
  ['getAutomationRun', (actor) => automationsQueryAccess.getAutomationRun(actor, 'run_1')],
];

describe('automationsQueryAccess', () => {
  it('has an entry for every query', () => {
    expect(Object.keys(automationsQueryAccess).sort()).toEqual(
      [
        ...entries.map(([name]) => name),
        'listMemberNotifications',
        'getMemberNotification',
        'getMemberNotificationUnreadCounts',
      ].sort(),
    );
  });

  it.each(entries)('%s refuses a caller who holds nothing', (_name, scopeOf) => {
    expect(() => scopeOf(actorWith())).toThrow(ForbiddenError);
  });

  it.each(entries)('%s needs automations:read', (_name, scopeOf) => {
    const reader = actorWith({ id: 'ou_emma', orgId: 'org_acme', org: ['automations:read'] });

    expect(scopeOf(reader)).toMatchObject({ orgId: 'org_acme', viewerId: 'ou_emma' });
    expect(() => scopeOf(actorWith({ org: ['integrations:read'] }))).toThrow(ForbiddenError);
  });

  it.each(entries)('%s opens to a caller who may write automations', (_name, scopeOf) => {
    const writer = actorWith({ id: 'ou_sarah', orgId: 'org_acme', org: ['automations:write'] });

    expect(scopeOf(writer)).toMatchObject({ orgId: 'org_acme', viewerId: 'ou_sarah' });
  });

  it('passes the run triggers whose events the caller may read', () => {
    const reader = actorWith({ org: ['automations:read'] });
    const staff = actorWith({ org: ['automations:read', 'access:read', 'people:read'] });
    const triggersOf = (actor: Actor) =>
      automationsQueryAccess.listAutomationRuns(actor, 'atm_1', { page: 1, pageSize: 20 }).triggers;

    expect(triggersOf(reader)).toContain('automation.schedule.fired');
    expect(triggersOf(reader)).not.toContain('entitlement.created');
    expect(triggersOf(reader)).not.toContain('organization.invite.created');
    expect(triggersOf(staff)).toContain('entitlement.created');
    expect(triggersOf(staff)).toContain('organization.invite.created');
    expect(automationsQueryAccess.getAutomationRun(staff, 'run_1').triggers).toEqual(
      triggersOf(staff),
    );
  });

  it('does not open workflows through a permission held on one course', () => {
    const instructor = actorWith({ content: { crs_1: ['courses:write', 'progress:read'] } });

    expect(() =>
      automationsQueryAccess.listAutomations(instructor, { page: 1, pageSize: 20 }),
    ).toThrow(ForbiddenError);
  });

  it('opens the notification reads to any member, with what they read and moderate', () => {
    const member = actorWith({ id: 'ou_james', orgId: 'org_acme' });
    const none = { org: false, content: [] };

    expect(automationsQueryAccess.listMemberNotifications(member, { page: 1, pageSize: 20 })).toEqual({
      orgId: 'org_acme',
      viewerId: 'ou_james',
      communities: { reads: none, moderates: none },
      courses: { reads: none, moderates: none },
      downloads: none,
      events: none,
      bundles: false,
    });
  });

  it('carries the permissions held on single items into the notification scope', () => {
    const moderator = actorWith({
      id: 'ou_emma',
      orgId: 'org_acme',
      org: ['bundles:read'],
      content: { cmy_1: ['communities:read', 'communities:moderate'], crs_1: ['courses:read'] },
    });

    const scope = automationsQueryAccess.getMemberNotificationUnreadCounts(moderator);

    expect(scope.bundles).toBe(true);
    expect(scope.communities.reads).toEqual({ org: false, content: ['cmy_1'] });
    expect(scope.communities.moderates).toEqual({ org: false, content: ['cmy_1'] });
    expect(scope.courses.reads).toEqual({ org: false, content: ['crs_1'] });
    expect(automationsQueryAccess.getMemberNotification(moderator, 'ntf_1')).toEqual(scope);
  });
});
