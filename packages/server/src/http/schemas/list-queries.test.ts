import { describe, expect, it } from 'vitest';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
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

describe('every exported query schema', () => {
  it('refuses a parameter it does not declare', async () => {
    const dir = fileURLToPath(new URL('.', import.meta.url));
    const names = readdirSync(dir)
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
      .map((file) => file.slice(0, -'.ts'.length));
    const loose: string[] = [];
    for (const name of names) {
      const loaded = (await import(/* @vite-ignore */ `./${name}.js`)) as Record<string, unknown>;
      for (const [exportName, value] of Object.entries(loaded)) {
        if (!exportName.endsWith('Query') || !isSchema(value)) {
          continue;
        }
        const parsed = value.safeParse({ notADeclaredField: 'x' });
        const unrecognized =
          !parsed.success &&
          (parsed.error?.issues ?? []).some((issue) => issue.code === 'unrecognized_keys');
        if (!unrecognized) {
          loose.push(`${name}.ts ${exportName}`);
        }
      }
    }
    expect(
      loose,
      'End the schema with .strict(), or build it with z.strictObject, as PeopleQuery does. An undeclared query parameter is a 400, not a value that gets stripped.',
    ).toEqual([]);
  });
});

function isSchema(value: unknown): value is {
  safeParse(data: unknown): { success: boolean; error?: { issues: { code: string }[] } };
} {
  return typeof value === 'object' && value !== null && 'safeParse' in value;
}
