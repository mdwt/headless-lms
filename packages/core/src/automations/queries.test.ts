import { describe, expect, it } from 'vitest';
import { ForbiddenError } from '../shared/errors.js';
import type { Actor } from '../shared/actor.js';
import { actorWith } from '../organizations/index.js';
import { automationsQueryAccess } from './queries.js';

const entries: [string, (actor: Actor) => unknown][] = [
  ['listAutomations', (actor) => automationsQueryAccess.listAutomations(actor)],
  ['getAutomation', (actor) => automationsQueryAccess.getAutomation(actor, 'atm_1')],
  ['listWebhooks', (actor) => automationsQueryAccess.listWebhooks(actor)],
  ['getWebhook', (actor) => automationsQueryAccess.getWebhook(actor, 'atm_2')],
  [
    'listAutomationRuns',
    (actor) => automationsQueryAccess.listAutomationRuns(actor, 'atm_1', { page: 1, pageSize: 20 }),
  ],
  ['getAutomationRun', (actor) => automationsQueryAccess.getAutomationRun(actor, 'atm_1', 'run_1')],
];

describe('automationsQueryAccess', () => {
  it('has an entry for every query', () => {
    expect(Object.keys(automationsQueryAccess).sort()).toEqual(
      entries.map(([name]) => name).sort(),
    );
  });

  it.each(entries)('%s refuses a caller who holds nothing', (_name, scopeOf) => {
    expect(() => scopeOf(actorWith())).toThrow(ForbiddenError);
  });

  it.each(entries)('%s needs automations:read', (_name, scopeOf) => {
    const reader = actorWith({ id: 'ou_emma', orgId: 'org_acme', org: ['automations:read'] });

    expect(scopeOf(reader)).toEqual({ orgId: 'org_acme', viewerId: 'ou_emma' });
    expect(() => scopeOf(actorWith({ org: ['integrations:read'] }))).toThrow(ForbiddenError);
  });

  it.each(entries)('%s opens to a caller who may write automations', (_name, scopeOf) => {
    const writer = actorWith({ id: 'ou_sarah', orgId: 'org_acme', org: ['automations:write'] });

    expect(scopeOf(writer)).toEqual({ orgId: 'org_acme', viewerId: 'ou_sarah' });
  });

  it('does not open workflows through a permission held on one course', () => {
    const instructor = actorWith({ content: { crs_1: ['courses:write', 'progress:read'] } });

    expect(() => automationsQueryAccess.listAutomations(instructor)).toThrow(ForbiddenError);
  });
});
