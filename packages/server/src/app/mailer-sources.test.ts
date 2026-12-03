import { describe, expect, it } from 'vitest';
import { createMailerSources } from './mailer-sources.js';

const LEARN = {
  orgId: 'org_acme',
  id: 'app_learn',
  name: 'Acme Academy',
  slug: 'academy',
  domain: 'https://learn.acme.test',
  courses: true,
  community: false,
};

const sources = createMailerSources({
  organization: async (orgId) =>
    orgId === 'org_acme'
      ? { id: 'org_acme', name: 'Acme', slug: 'acme', metadata: { plan: 'pro' } }
      : null,
  apps: async (orgId) => (orgId === 'org_acme' ? [LEARN] : []),
  person: async (email) =>
    email === 'sarah@example.com'
      ? { id: 'usr_1', firstName: 'Sarah', lastName: null, email, image: 'x' }
      : null,
  orgUser: async (orgId, orgUserId) =>
    orgId === 'org_acme'
      ? ([
          { id: 'ou_sarah', userId: 'usr_sarah', status: 'active' as const },
          { id: 'ou_invited', userId: 'usr_invited', status: 'invited' as const },
        ].find((orgUser) => orgUser.id === orgUserId) ?? null)
      : null,
  personIn: async (orgId, userId) =>
    orgId !== 'org_acme'
      ? null
      : userId === 'usr_sarah'
        ? { firstName: 'Sarah', lastName: 'Lee' }
        : userId === 'usr_invited'
          ? { firstName: 'Nina', lastName: 'Invited' }
          : null,
});

describe('what the mailer reads', () => {
  it('is the organization with its apps, and only the fields a template receives', async () => {
    expect(await sources.organization('org_acme')).toEqual({
      organization: { id: 'org_acme', name: 'Acme', slug: 'acme', metadata: { plan: 'pro' } },
      apps: [LEARN],
    });
  });

  it('is nothing for an organization that does not exist', async () => {
    expect(await sources.organization('org_gone')).toBeNull();
  });

  it('is the person who has an address, or nothing', async () => {
    expect(await sources.recipient('sarah@example.com')).toEqual({
      id: 'usr_1',
      firstName: 'Sarah',
      lastName: null,
    });
    expect(await sources.recipient('nobody@example.com')).toBeNull();
  });

  it('is the org user as the organization sees them: names only for an active one', async () => {
    expect(await sources.orgUser('org_acme', 'ou_sarah')).toEqual({
      id: 'ou_sarah',
      firstName: 'Sarah',
      lastName: 'Lee',
    });
    expect(await sources.orgUser('org_acme', 'ou_invited')).toEqual({
      id: 'ou_invited',
      firstName: null,
      lastName: null,
    });
    expect(await sources.orgUser('org_other', 'ou_sarah')).toBeNull();
  });
});
