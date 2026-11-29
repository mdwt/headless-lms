import { describe, expect, it } from 'vitest';
import { contentTypeSchema } from '@headless-lms/core/schemas';
import { EntitlementsOverviewQuery } from './dashboard.js';
import { EntitlementsQuery } from './entitlements.js';

describe('entitlements list query', () => {
  it("takes the grant's own sorts and filters", () => {
    for (const sort of ['grantedAt', 'expiresAt', 'status', 'source']) {
      expect(EntitlementsQuery.parse({ sort }).sort).toBe(sort);
      expect(EntitlementsQuery.parse({ sort: `-${sort}` }).sort).toBe(`-${sort}`);
    }
    expect(
      EntitlementsQuery.parse({
        orgUserId: 'ou_1',
        contentId: 'crs_1',
        bundleId: 'bnd_1',
        status: 'expired',
        source: ['manual', 'import'],
      }),
    ).toMatchObject({
      orgUserId: 'ou_1',
      contentId: 'crs_1',
      bundleId: 'bnd_1',
      status: ['expired'],
      source: ['manual', 'import'],
    });
  });

  it('refuses a search, a type and the holder and title sorts', () => {
    for (const sort of ['name', '-email', 'title']) {
      expect(EntitlementsQuery.safeParse({ sort }).success, sort).toBe(false);
    }
    expect(EntitlementsQuery.safeParse({ search: 'ada' }).success).toBe(false);
    expect(EntitlementsQuery.safeParse({ type: 'course' }).success).toBe(false);
  });
});

describe('entitlements overview query', () => {
  it('filters by every content type', () => {
    for (const type of contentTypeSchema.options) {
      expect(EntitlementsOverviewQuery.parse({ type }).type).toBe(type);
    }
    expect(contentTypeSchema.options).toContain('community');
  });

  it('refuses a type that is not a content type', () => {
    expect(EntitlementsOverviewQuery.safeParse({ type: 'bundle' }).success).toBe(false);
  });
});
