import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { ConflictError, NotFoundError } from '@headless-lms/core/shared/errors';
import type { Container } from '../../app/container.js';
import { platformKeyCheck } from '../../app/platform.js';
import { errorHandler } from '../plugins/error-handler.js';
import { registerPlatformAuth } from '../plugins/platform.js';
import { platformRoutes } from './platform.js';

const PLATFORM_KEY = 'p'.repeat(40);
const NOW = new Date('2026-01-01T00:00:00.000Z');
const API_KEY = {
  id: 'key_1',
  name: 'Shop',
  start: 'hlms_a',
  role: { key: 'owner', name: 'Owner' },
  createdAt: NOW,
  lastUsedAt: null,
  expiresAt: null,
  key: 'hlms_secret',
};

const SHOWN = { firstName: 'Sarah', lastName: 'Lee', email: 'team@sarahsyoga.example' };

const YOGA = {
  name: "Sarah's Yoga",
  slug: 'sarahs-yoga',
  metadata: { plan: 'pro' },
  platformAccount: SHOWN,
};

let calls: unknown[][] = [];
let failure: Error | null = null;
let withoutPlatformAccount = false;

type AccountInput = { firstName: string; lastName?: string | null; email: string };

function shownAs(input: AccountInput) {
  return { firstName: input.firstName, lastName: input.lastName ?? null, email: input.email };
}

const container = {
  organizations: {
    createPlatformOrganization: async (input: { platformAccount: AccountInput }) => {
      calls.push(['createPlatformOrganization', input]);
      if (failure) {
        throw failure;
      }
      return {
        organization: {
          id: 'org_1',
          name: "Sarah's Yoga",
          slug: 'sarahs-yoga',
          metadata: { plan: 'pro' },
          platformAccount: shownAs(input.platformAccount),
          createdAt: NOW,
        },
        apiKey: API_KEY,
      };
    },
    createPlatformApiKey: async (orgId: string, name: string) => {
      calls.push(['createPlatformApiKey', orgId, name]);
      if (failure) {
        throw failure;
      }
      return { ...API_KEY, name };
    },
    getPlatformOrganization: async (slug: string) => {
      calls.push(['getPlatformOrganization', slug]);
      if (failure) {
        throw failure;
      }
      return {
        id: 'org_1',
        name: "Sarah's Yoga",
        slug: 'sarahs-yoga',
        metadata: { plan: 'pro' },
        platformAccount: withoutPlatformAccount ? null : SHOWN,
        createdAt: NOW,
      };
    },
    updatePlatformOrganization: async (orgId: string, input: { platformAccount: AccountInput }) => {
      calls.push(['updatePlatformOrganization', orgId, input]);
      if (failure) {
        throw failure;
      }
      return {
        id: orgId,
        name: "Sarah's Yoga",
        slug: 'sarahs-yoga',
        metadata: { plan: 'pro' },
        platformAccount: shownAs(input.platformAccount),
        createdAt: NOW,
      };
    },
  },
} as unknown as Container;

let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  registerPlatformAuth(
    app,
    platformKeyCheck({ key: PLATFORM_KEY, accountEmail: 'platform@example.test' }),
  );
  await platformRoutes(app, container);
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  calls = [];
  failure = null;
  withoutPlatformAccount = false;
});

const auth = { authorization: `Bearer ${PLATFORM_KEY}` };

describe('platform routes', () => {
  it('creates an organization and returns it with its API key', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/platform/organizations',
      headers: auth,
      payload: YOGA,
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({
      organization: {
        id: 'org_1',
        name: "Sarah's Yoga",
        slug: 'sarahs-yoga',
        metadata: { plan: 'pro' },
        platformAccount: SHOWN,
        createdAt: NOW.toISOString(),
      },
      apiKey: { ...API_KEY, createdAt: NOW.toISOString() },
    });
    expect(calls).toEqual([['createPlatformOrganization', YOGA]]);
  });

  it('creates an organization without a slug', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/platform/organizations',
      headers: auth,
      payload: { name: "Sarah's Yoga", platformAccount: SHOWN },
    });
    expect(res.statusCode).toBe(201);
    expect(calls).toEqual([
      ['createPlatformOrganization', { name: "Sarah's Yoga", platformAccount: SHOWN }],
    ]);
  });

  it('refuses metadata beyond its limits', async () => {
    for (const payload of [
      { ...YOGA, metadata: { plan: 1 } },
      { ...YOGA, metadata: { ['k'.repeat(41)]: 'v' } },
      { ...YOGA, metadata: { plan: 'v'.repeat(501) } },
      {
        ...YOGA,
        metadata: Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`k${i}`, 'v'])),
      },
    ]) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/platform/organizations',
        headers: auth,
        payload,
      });
      expect(res.statusCode).toBe(400);
    }
    expect(calls).toEqual([]);
  });

  it('creates another key for an organization', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/platform/organizations/org_1/api-keys',
      headers: auth,
      payload: { name: 'Rotated' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ name: 'Rotated', key: 'hlms_secret' });
    expect(calls).toEqual([['createPlatformApiKey', 'org_1', 'Rotated']]);
  });

  it('finds an organization by its slug', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/platform/organizations?slug=sarahs-yoga',
      headers: auth,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      id: 'org_1',
      name: "Sarah's Yoga",
      slug: 'sarahs-yoga',
      metadata: { plan: 'pro' },
      platformAccount: SHOWN,
      createdAt: NOW.toISOString(),
    });
    expect(calls).toEqual([['getPlatformOrganization', 'sarahs-yoga']]);
  });

  it('finds an organization that has no platform account details', async () => {
    withoutPlatformAccount = true;
    const res = await app.inject({
      method: 'GET',
      url: '/api/platform/organizations?slug=sarahs-yoga',
      headers: auth,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: 'org_1', platformAccount: null });
  });

  it('takes a platform account without a last name and returns lastName null', async () => {
    const single = { firstName: 'Sarahs Yoga', email: 'team@sarahsyoga.example' };
    for (const platformAccount of [single, { ...single, lastName: null }]) {
      const update = await app.inject({
        method: 'PATCH',
        url: '/api/platform/organizations/org_1',
        headers: auth,
        payload: { platformAccount },
      });
      expect(update.statusCode).toBe(200);
      expect(update.json().platformAccount).toEqual({ ...single, lastName: null });
      const create = await app.inject({
        method: 'POST',
        url: '/api/platform/organizations',
        headers: auth,
        payload: { ...YOGA, platformAccount },
      });
      expect(create.statusCode).toBe(201);
      expect(create.json().organization.platformAccount).toEqual({ ...single, lastName: null });
    }
    const blank = await app.inject({
      method: 'PATCH',
      url: '/api/platform/organizations/org_1',
      headers: auth,
      payload: { platformAccount: { ...single, lastName: ' ' } },
    });
    expect(blank.statusCode).toBe(400);
  });

  it('changes how the platform account appears in an organization', async () => {
    const moved = { firstName: 'Emma', lastName: 'Stone', email: 'studio@sarahsyoga.example' };
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/platform/organizations/org_1',
      headers: auth,
      payload: { platformAccount: moved },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: 'org_1', platformAccount: moved });
    expect(calls).toEqual([['updatePlatformOrganization', 'org_1', { platformAccount: moved }]]);
  });

  it('refuses a platform account without a name or an address, and maps an unknown org to 404', async () => {
    for (const platformAccount of [
      undefined,
      null,
      { ...SHOWN, email: 'nobody' },
      { ...SHOWN, firstName: ' ' },
      { lastName: 'Lee', email: 'team@sarahsyoga.example' },
    ]) {
      const update = await app.inject({
        method: 'PATCH',
        url: '/api/platform/organizations/org_1',
        headers: auth,
        payload: { platformAccount },
      });
      expect(update.statusCode).toBe(400);
      const create = await app.inject({
        method: 'POST',
        url: '/api/platform/organizations',
        headers: auth,
        payload: { ...YOGA, platformAccount },
      });
      expect(create.statusCode).toBe(400);
    }
    const noKey = await app.inject({
      method: 'PATCH',
      url: '/api/platform/organizations/org_1',
      payload: { platformAccount: SHOWN },
    });
    expect(noKey.statusCode).toBe(401);
    expect(calls).toEqual([]);
    failure = new NotFoundError('Organization', 'org_9');
    const missing = await app.inject({
      method: 'PATCH',
      url: '/api/platform/organizations/org_9',
      headers: auth,
      payload: { platformAccount: SHOWN },
    });
    expect(missing.statusCode).toBe(404);
  });

  it('refuses a lookup without a slug or without the platform key, and maps an unknown slug to 404', async () => {
    const noSlug = await app.inject({
      method: 'GET',
      url: '/api/platform/organizations',
      headers: auth,
    });
    expect(noSlug.statusCode).toBe(400);
    const noKey = await app.inject({
      method: 'GET',
      url: '/api/platform/organizations?slug=sarahs-yoga',
    });
    expect(noKey.statusCode).toBe(401);
    expect(calls).toEqual([]);
    failure = new NotFoundError('Organization', 'gone');
    const missing = await app.inject({
      method: 'GET',
      url: '/api/platform/organizations?slug=gone',
      headers: auth,
    });
    expect(missing.statusCode).toBe(404);
  });

  it('checks the platform key before query and body validation', async () => {
    const badBody = await app.inject({
      method: 'POST',
      url: '/api/platform/organizations',
      payload: { name: '' },
    });
    expect(badBody.statusCode).toBe(401);
    const wrongKey = await app.inject({
      method: 'POST',
      url: '/api/platform/organizations',
      headers: { authorization: `Bearer ${'x'.repeat(40)}` },
      payload: { name: '' },
    });
    expect(wrongKey.statusCode).toBe(401);
    const missingQuery = await app.inject({
      method: 'GET',
      url: '/api/platform/organizations',
    });
    expect(missingQuery.statusCode).toBe(401);
    expect(calls).toEqual([]);
  });

  it('refuses a missing or wrong platform key, and an API key, before doing anything', async () => {
    for (const headers of [
      {},
      { authorization: `Bearer ${'x'.repeat(40)}` },
      { authorization: PLATFORM_KEY },
      { 'x-api-key': PLATFORM_KEY },
      { authorization: 'Bearer hlms_secret' },
    ]) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/platform/organizations',
        headers,
        payload: YOGA,
      });
      expect(res.statusCode).toBe(401);
    }
    expect(calls).toEqual([]);
  });

  it('maps a taken slug to 409, an unknown org to 404 and a bad slug to 400', async () => {
    failure = new ConflictError('That slug is already in use');
    const taken = await app.inject({
      method: 'POST',
      url: '/api/platform/organizations',
      headers: auth,
      payload: { ...YOGA, slug: 'taken' },
    });
    expect(taken.statusCode).toBe(409);
    failure = new NotFoundError('Organization', 'org_9');
    const missing = await app.inject({
      method: 'POST',
      url: '/api/platform/organizations/org_9/api-keys',
      headers: auth,
      payload: { name: 'x' },
    });
    expect(missing.statusCode).toBe(404);
    const bad = await app.inject({
      method: 'POST',
      url: '/api/platform/organizations',
      headers: auth,
      payload: { ...YOGA, slug: 'Not A Slug' },
    });
    expect(bad.statusCode).toBe(400);
  });
});

describe('platformKeyCheck', () => {
  it('refuses a short key or an account without an email', () => {
    expect(() => platformKeyCheck({ key: 'short', accountEmail: 'a@b.c' })).toThrow();
    expect(() => platformKeyCheck({ key: PLATFORM_KEY, accountEmail: 'nobody' })).toThrow();
  });
});
