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
    expect(Object.keys(identityQueryAccess).sort()).toEqual(entries.map(([name]) => name).sort());
  });

  it.each(entries)('%s opens to a member who holds no permission', (_name, scopeOf) => {
    const james = actorWith({ id: 'ou_james', orgId: 'org_acme' });

    expect(scopeOf(james)).toEqual({ orgId: 'org_acme', viewerId: 'ou_james' });
  });

  it.each(entries)('%s reads as the caller, whatever they hold', (_name, scopeOf) => {
    const sarah = actorWith({ id: 'ou_sarah', orgId: 'org_acme', owner: true });

    expect(scopeOf(sarah)).toEqual({ orgId: 'org_acme', viewerId: 'ou_sarah' });
  });
});
