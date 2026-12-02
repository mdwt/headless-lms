import { describe, expect, it } from 'vitest';
import { AssetsQuery } from './assets.js';
import { AutomationRunsQuery, AutomationsQuery, WebhooksQuery } from './automations.js';
import { CommentThreadsQuery } from './discussion.js';
import { EnrollmentSeriesQuery, EntitlementsQuery } from './entitlements.js';
import { ResendInvite } from './invites.js';
import { PeopleQuery } from './members.js';
import { PlatformOrganizationQuery } from './platform.js';
import { ListQuery, PageQuery } from './shared.js';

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

  it('read a number from its text and refuse a boolean', () => {
    const numbers = [
      [ListQuery, 'page'],
      [ListQuery, 'pageSize'],
      [PageQuery, 'page'],
      [PageQuery, 'pageSize'],
      [CommentThreadsQuery, 'page'],
      [CommentThreadsQuery, 'pageSize'],
      [EnrollmentSeriesQuery, 'days'],
    ] as const;
    for (const [schema, field] of numbers) {
      expect(schema.parse({ [field]: '7' })[field as keyof object], field).toBe(7);
      expect(schema.parse({ [field]: 7 })[field as keyof object], field).toBe(7);
      for (const value of [true, false, '', 'seven', null]) {
        expect(schema.safeParse({ [field]: value }).success, `${field} ${value}`).toBe(false);
      }
    }
  });
});
