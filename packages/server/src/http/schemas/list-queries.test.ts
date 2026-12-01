import { describe, expect, it } from 'vitest';
import { AssetsQuery } from './assets.js';
import { AutomationRunsQuery, AutomationsQuery, WebhooksQuery } from './automations.js';
import { EnrollmentSeriesQuery, EntitlementsQuery } from './entitlements.js';
import { ResendInvite } from './invites.js';
import { PeopleQuery } from './members.js';
import { PlatformOrganizationQuery } from './platform.js';

describe('list and lookup query strings', () => {
  it('refuse a parameter they do not declare', () => {
    const queries = {
      AssetsQuery,
      AutomationRunsQuery,
      AutomationsQuery,
      EnrollmentSeriesQuery,
      EntitlementsQuery,
      PeopleQuery,
      PlatformOrganizationQuery,
      ResendInvite,
      WebhooksQuery,
    };
    const accepted = Object.entries(queries)
      .filter(([, schema]) => schema.safeParse({ slug: 'acme', stauts: 'active' }).success)
      .map(([name]) => name);
    expect(accepted).toEqual([]);
  });
});
