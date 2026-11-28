import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { Container } from '../../app/container.js';
import { registerAuth } from '../plugins/auth.js';
import { errorHandler } from '../plugins/error-handler.js';
import { activitiesRoutes } from './activities.js';
import { bundlesRoutes } from './bundles.js';
import { communitiesRoutes } from './communities.js';
import { coursesRoutes } from './courses.js';
import { mcpEndpoints } from '../../app/mcp-endpoints.js';
import { actorWith } from '@headless-lms/core/organizations';
import { communitySettingsDefaults } from '@headless-lms/core/schemas';
import { resolvedCaller } from '../test-caller.js';

const ORG = { id: 'org_1', name: 'Acme', slug: 'acme', externalId: 'org_1' };
const OWNER = actorWith({ id: 'ou_owner', orgId: ORG.id, owner: true });
const orgUser = { id: 'ou_owner', orgId: ORG.id };
const AT = new Date('2026-11-01T00:00:00.000Z');
const calls: [string, ...unknown[]][] = [];
const empty = { rows: [], total: 0, page: 1, pageSize: 20 };

function record(name: string, result: unknown) {
  return async (...args: unknown[]) => {
    calls.push([name, ...args.slice(0, -1)]);
    return result;
  };
}

const module = {
  orgId: ORG.id,
  id: 'mod_1',
  courseId: 'crs_1',
  title: 'Starter',
  seq: 0,
  createdAt: AT,
  updatedAt: AT,
};
const activity = {
  orgId: ORG.id,
  id: 'act_1',
  moduleId: 'mod_1',
  courseId: 'crs_1',
  seq: 0,
  settings: null,
  createdAt: AT,
  updatedAt: AT,
};

const container = {
  mcp: mcpEndpoints({
    authBaseURL: 'https://lms.example.com',
    adminAppUrl: 'https://admin.example.com',
  }),
  auth: {
    verify: async () => ({
      user: { id: 'usr_1', email: 'a@b.c' },
      session: { activeOrganizationId: ORG.id },
    }),
  },
  organizations: {
    getByExternalId: async () => ORG,
    getById: async () => ORG,
    getOrgUser: async () => orgUser,
    actorFor: async () => OWNER,
    resolveCaller: async () => resolvedCaller(ORG, { id: 'usr_1' }, orgUser, OWNER),
  },
  identity: { getUserByExternalId: async () => ({ id: 'usr_1' }) },
  requestContext: { set: () => {} },
  content: {
    listCourses: record('listCourses', empty),
    listBundles: record('listBundles', empty),
    listCommunities: record('listCommunities', {
      rows: [
        {
          orgId: ORG.id,
          id: 'cmy_1',
          type: 'community',
          title: 'Pottery club',
          slug: 'pottery-club',
          description: '',
          status: 'published',
          thumbnailAssetId: null,
          thumbnailUrl: null,
          settings: communitySettingsDefaults,
          spaceCount: 3,
          createdAt: AT,
          updatedAt: AT,
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    }),
    listBundleItems: record('listBundleItems', {
      rows: [
        {
          orgId: ORG.id,
          bundleId: 'bnd_1',
          contentId: 'crs_1',
          type: 'course',
          title: 'Wheel Throwing',
          createdAt: AT,
          updatedAt: AT,
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    }),
    getCourseOutline: record('getCourseOutline', [{ ...module, activities: [activity] }]),
    listActivityViews: record('listActivityViews', {
      rows: [{ ...activity, assetUrls: {} }],
      total: 1,
      page: 2,
      pageSize: 1,
    }),
    getActivityView: record('getActivityView', { ...activity, assetUrls: {} }),
  },
} as unknown as Container;

let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  registerAuth(app, container);
  await coursesRoutes(app, container);
  await activitiesRoutes(app, container);
  await bundlesRoutes(app, container);
  await app.register(async (scoped) => {
    scoped.addHook('onRequest', scoped.requireOrgSession);
    await communitiesRoutes(scoped, container);
  });
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  calls.length = 0;
});

describe('content lists', () => {
  it('passes a sort from the list set on, in either direction', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/courses?sort=-updatedAt&search=wheel&status=published',
    });
    expect(res.statusCode).toBe(200);
    expect(calls).toEqual([
      [
        'listCourses',
        { page: 1, pageSize: 20, sort: '-updatedAt', search: 'wheel', status: ['published'] },
      ],
    ]);
  });

  it('reads a repeated filter as several values, each kept whole', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/courses?status=draft&status=published&category=Design%2C%20UX&category=Data',
    });
    expect(res.statusCode).toBe(200);
    expect(calls).toEqual([
      [
        'listCourses',
        {
          page: 1,
          pageSize: 20,
          status: ['draft', 'published'],
          category: ['Design, UX', 'Data'],
        },
      ],
    ]);
  });

  it('refuses a sort key outside the list set and an unknown parameter', async () => {
    for (const url of [
      '/api/courses?sort=name',
      '/api/courses?sort=-name',
      '/api/courses?limit=5',
      '/api/bundles?sort=title',
      '/api/courses?pageSize=101',
      '/api/courses?status=draft,published',
    ]) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(400);
    }
    expect(calls).toEqual([]);
  });

  it('gives each community its number of spaces', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/communities?sort=title' });
    expect(res.statusCode).toBe(200);
    expect(res.json().rows[0]).toMatchObject({ id: 'cmy_1', spaceCount: 3 });
    expect(calls).toEqual([['listCommunities', { page: 1, pageSize: 20, sort: 'title' }]]);
  });

  it('has no list across content types', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/content' });
    expect(res.statusCode).toBe(404);
  });

  it("pages a bundle's content, each item with its type and title", async () => {
    const res = await app.inject({ method: 'GET', url: '/api/bundles/bnd_1/items?pageSize=5' });
    expect(res.statusCode).toBe(200);
    expect(res.json().rows[0]).toMatchObject({ type: 'course', title: 'Wheel Throwing' });
    expect(calls).toEqual([['listBundleItems', 'bnd_1', { page: 1, pageSize: 5 }]]);
  });
});

describe('course outline and activities', () => {
  it('gives the modules in order with their activities, keeping null settings null', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/courses/crs_1/outline?keys=title,published,title',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([
      {
        ...module,
        createdAt: AT.toISOString(),
        updatedAt: AT.toISOString(),
        activities: [{ ...activity, createdAt: AT.toISOString(), updatedAt: AT.toISOString() }],
      },
    ]);
    expect(calls).toEqual([['getCourseOutline', 'crs_1', ['title', 'published']]]);
  });

  it('refuses an outline query with anything but keys', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/courses/crs_1/outline?keys=title&page=2',
    });
    expect(res.statusCode).toBe(400);
    expect(calls).toEqual([]);
  });

  it('pages the activities with their whole settings', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/courses/crs_1/activities?page=2&pageSize=1',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ total: 1, page: 2, pageSize: 1 });
    expect(calls).toEqual([['listActivityViews', 'crs_1', { page: 2, pageSize: 1 }]]);
  });

  it('has no separate module list and reads one activity of a course', async () => {
    expect(
      (await app.inject({ method: 'GET', url: '/api/courses/crs_1/modules' })).statusCode,
    ).toBe(404);
    const res = await app.inject({ method: 'GET', url: '/api/courses/crs_1/activities/act_1' });
    expect(res.statusCode).toBe(200);
    expect(calls).toEqual([['getActivityView', 'crs_1', 'act_1']]);
  });
});
