import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { Container } from '../../app/container.js';
import { registerAuth } from '../plugins/auth.js';
import { errorHandler } from '../plugins/error-handler.js';
import { communitiesRoutes } from './communities.js';
import { memberCommunityRoutes } from './member/community.js';
import { mcpEndpoints } from '../../app/mcp-endpoints.js';
import { actorWith } from '@headless-lms/core/organizations';
import {
  communityDetailSchema,
  dmSettingsDefaults,
  spaceListItemSchema,
} from '@headless-lms/core/schemas';
import { NotFoundError } from '@headless-lms/core/shared/errors';
import type { CommunityDetail, SpaceListItem } from '@headless-lms/core/types';
import { resolvedCaller } from '../test-caller.js';

const ORG = { id: 'org_1', name: 'Acme', slug: 'acme', externalId: 'org_1' };
const JAMES = actorWith({ id: 'ou_james', orgId: ORG.id });
const AT = new Date('2026-05-12T16:00:00Z');
const COMMUNITY: CommunityDetail = {
  orgId: ORG.id,
  id: 'cmy_1',
  type: 'community',
  title: 'Spring cohort',
  slug: 'spring-cohort',
  description: '',
  status: 'published',
  thumbnailAssetId: null,
  thumbnailUrl: null,
  settings: { dm: dmSettingsDefaults, digest: null },
  createdAt: AT,
  updatedAt: AT,
  memberCount: 3,
  spaceCount: 1,
  member: true,
};
const SPACE: SpaceListItem = {
  orgId: ORG.id,
  id: 'spc_1',
  communityId: 'cmy_1',
  name: 'Lobby',
  description: 'Say hello',
  seq: 0,
  accessRule: 'all_members',
  capacity: null,
  settings: { comments: true, reactions: true, requireReview: false },
  coverAssetId: null,
  backgroundAssetId: null,
  iconAssetId: null,
  createdAt: AT,
  updatedAt: AT,
  coverUrl: null,
  backgroundUrl: null,
  iconUrl: null,
  topics: [
    {
      orgId: ORG.id,
      id: 'top_1',
      spaceId: 'spc_1',
      name: 'Wins',
      seq: 0,
      createdAt: AT,
      updatedAt: AT,
    },
  ],
  links: [
    {
      orgId: ORG.id,
      id: 'spl_1',
      spaceId: 'spc_1',
      contentId: 'crs_1',
      seq: 0,
      createdAt: AT,
      updatedAt: AT,
      type: 'course',
      title: 'Spanish Basics',
    },
  ],
  memberCount: 3,
  standing: null,
  locked: false,
  full: false,
  subscription: { state: 'muted', mutedUntil: null },
};

const queries = {
  listCommunities: vi.fn(async () => ({ rows: [COMMUNITY], total: 1, page: 1, pageSize: 20 })),
  getCommunity: vi.fn(async () => COMMUNITY),
  listSpaces: vi.fn(async () => [SPACE]),
  getSpace: vi.fn(async () => SPACE),
};
const content = {
  createCommunity: vi.fn(async () => 'cmy_1'),
  updateCommunity: vi.fn(async () => undefined),
  deleteCommunity: vi.fn(async () => undefined),
  createSpace: vi.fn(async () => 'spc_1'),
  updateSpace: vi.fn(async () => undefined),
  deleteSpace: vi.fn(async () => undefined),
  reorderSpaces: vi.fn(async () => undefined),
  setSpaceTopics: vi.fn(async () => undefined),
  addSpaceLink: vi.fn(async () => undefined),
  removeSpaceLink: vi.fn(async () => undefined),
  reorderSpaceLinks: vi.fn(async () => undefined),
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
    getOrgUser: async () => ({ id: JAMES.id, orgId: ORG.id }),
    actorFor: async () => JAMES,
    resolveCaller: async () =>
      resolvedCaller(ORG, { id: 'usr_1' }, { id: JAMES.id, orgId: ORG.id }, JAMES),
  },
  identity: { getUserByExternalId: async () => ({ id: 'usr_1' }) },
  requestContext: { set: () => {} },
  reporting: { admin: {}, member: {} },
  notificationCategories: { community: {} },
  chats: {},
  subscriptions: {},
  content,
  queries: { content: queries },
  entitlements: {},
} as unknown as Container;

let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  registerAuth(app, container);
  app.addHook('onRequest', app.requireOrgSession);
  await communitiesRoutes(app, container);
  await memberCommunityRoutes(app, container);
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('community routes', () => {
  it('lists communities through the query with the filters read from the query string', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/communities?search=cohort&status=published&sort=-updatedAt&page=2&pageSize=5',
    });

    expect(res.statusCode).toBe(200);
    expect(queries.listCommunities).toHaveBeenCalledWith(
      { page: 2, pageSize: 5, search: 'cohort', status: 'published', sort: '-updatedAt' },
      JAMES,
    );
    expect(res.json().rows[0]).toMatchObject({ id: 'cmy_1', memberCount: 3, member: true });
  });

  it('refuses a sort key or a status the list does not have', async () => {
    for (const query of ['sort=members', 'status=archived']) {
      const res = await app.inject({ method: 'GET', url: `/api/communities?${query}` });
      expect(res.statusCode, query).toBe(400);
    }
    expect(queries.listCommunities).not.toHaveBeenCalled();
  });

  it('returns one community as the query reads it, in the documented shape', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/communities/cmy_1' });

    expect(res.statusCode).toBe(200);
    expect(queries.getCommunity).toHaveBeenCalledWith('cmy_1', JAMES);
    expect(communityDetailSchema.parse(res.json())).toEqual(COMMUNITY);
  });

  it('answers 404 when the query does not find the community', async () => {
    queries.getCommunity.mockRejectedValueOnce(new NotFoundError('Community', 'cmy_9'));

    expect((await app.inject({ method: 'GET', url: '/api/communities/cmy_9' })).statusCode).toBe(
      404,
    );
  });

  it('creates a community and returns it as the query reads it afterwards', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/communities',
      payload: { title: 'Spring cohort' },
    });

    expect(res.statusCode).toBe(201);
    expect(content.createCommunity).toHaveBeenCalledWith({ title: 'Spring cohort' }, JAMES);
    expect(queries.getCommunity).toHaveBeenCalledWith('cmy_1', JAMES);
    expect(res.json().id).toBe('cmy_1');
  });

  it('changes fields, status and settings through the one update', async () => {
    const digest = { cadence: 'weekly', weekday: 4, hour: 7, timeZone: 'Europe/Madrid' };
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/communities/cmy_1',
      payload: { status: 'published', settings: { memberToMember: false, digest } },
    });

    expect(res.statusCode).toBe(200);
    expect(content.updateCommunity).toHaveBeenCalledWith(
      'cmy_1',
      { status: 'published', settings: { memberToMember: false, digest } },
      JAMES,
    );
    expect(queries.getCommunity).toHaveBeenCalledWith('cmy_1', JAMES);
  });

  it('no longer serves publish, unpublish, the settings patch or the member reads', async () => {
    const gone = [
      { method: 'POST' as const, url: '/api/communities/cmy_1/publish' },
      { method: 'POST' as const, url: '/api/communities/cmy_1/unpublish' },
      { method: 'PATCH' as const, url: '/api/communities/cmy_1/settings', payload: {} },
      { method: 'GET' as const, url: '/api/member/communities/cmy_1/home' },
      { method: 'GET' as const, url: '/api/member/communities/cmy_1/spaces/spc_1' },
    ];
    for (const request of gone) {
      const res = await app.inject(request);
      expect(res.statusCode, request.url).toBe(404);
    }
    expect(content.updateCommunity).not.toHaveBeenCalled();
    expect(queries.getSpace).not.toHaveBeenCalled();
  });
});

describe('space routes', () => {
  it('lists the spaces of a community through the query', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/communities/cmy_1/spaces' });

    expect(res.statusCode).toBe(200);
    expect(queries.listSpaces).toHaveBeenCalledWith('cmy_1', JAMES);
    expect(res.json()).toHaveLength(1);
    expect(spaceListItemSchema.parse(res.json()[0])).toEqual(SPACE);
  });

  it('returns one space as the query reads it, locked or open in the same shape', async () => {
    const locked: SpaceListItem = {
      ...SPACE,
      description: null,
      capacity: null,
      settings: null,
      topics: [],
      links: [],
      standing: 'requested',
      locked: true,
      full: true,
      subscription: null,
    };
    queries.getSpace.mockResolvedValueOnce(locked);

    const res = await app.inject({ method: 'GET', url: '/api/communities/cmy_1/spaces/spc_1' });

    expect(res.statusCode).toBe(200);
    expect(queries.getSpace).toHaveBeenCalledWith('cmy_1', 'spc_1', JAMES);
    expect(spaceListItemSchema.parse(res.json())).toEqual(locked);
  });

  it('creates a space and returns it as the query reads it afterwards', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/communities/cmy_1/spaces',
      payload: { name: 'Lobby' },
    });

    expect(res.statusCode).toBe(201);
    expect(content.createSpace).toHaveBeenCalledWith('cmy_1', { name: 'Lobby' }, JAMES);
    expect(queries.getSpace).toHaveBeenCalledWith('cmy_1', 'spc_1', JAMES);
  });

  it('runs each command on a space and then reads the space once', async () => {
    const calls = [
      {
        request: {
          method: 'PATCH' as const,
          url: '/api/communities/cmy_1/spaces/spc_1',
          payload: { capacity: 20 },
        },
        status: 200,
        command: content.updateSpace,
        args: ['cmy_1', 'spc_1', { capacity: 20 }, JAMES],
      },
      {
        request: {
          method: 'PUT' as const,
          url: '/api/communities/cmy_1/spaces/spc_1/topics',
          payload: { topics: [{ name: 'Wins' }] },
        },
        status: 200,
        command: content.setSpaceTopics,
        args: ['cmy_1', 'spc_1', { topics: [{ name: 'Wins' }] }, JAMES],
      },
      {
        request: {
          method: 'POST' as const,
          url: '/api/communities/cmy_1/spaces/spc_1/links',
          payload: { contentId: 'crs_1' },
        },
        status: 201,
        command: content.addSpaceLink,
        args: ['cmy_1', 'spc_1', 'crs_1', JAMES],
      },
      {
        request: {
          method: 'DELETE' as const,
          url: '/api/communities/cmy_1/spaces/spc_1/links/spl_1',
        },
        status: 200,
        command: content.removeSpaceLink,
        args: ['cmy_1', 'spc_1', 'spl_1', JAMES],
      },
      {
        request: {
          method: 'PUT' as const,
          url: '/api/communities/cmy_1/spaces/spc_1/links/order',
          payload: { ids: ['spl_1'] },
        },
        status: 200,
        command: content.reorderSpaceLinks,
        args: ['cmy_1', 'spc_1', ['spl_1'], JAMES],
      },
    ];
    for (const call of calls) {
      vi.clearAllMocks();
      const res = await app.inject(call.request);
      expect(res.statusCode, call.request.url).toBe(call.status);
      expect(call.command).toHaveBeenCalledWith(...call.args);
      expect(queries.getSpace).toHaveBeenCalledTimes(1);
      expect(queries.getSpace).toHaveBeenCalledWith('cmy_1', 'spc_1', JAMES);
      expect(res.json().id).toBe('spc_1');
    }
  });

  it('reorders the spaces and returns the list as the query reads it afterwards', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/communities/cmy_1/spaces/order',
      payload: { ids: ['spc_1'] },
    });

    expect(res.statusCode).toBe(200);
    expect(content.reorderSpaces).toHaveBeenCalledWith('cmy_1', ['spc_1'], JAMES);
    expect(queries.listSpaces).toHaveBeenCalledWith('cmy_1', JAMES);
    expect(res.json()).toHaveLength(1);
  });

  it('does not read the space when the command refuses', async () => {
    content.updateSpace.mockRejectedValueOnce(new NotFoundError('Space', 'spc_1'));

    const res = await app.inject({
      method: 'PATCH',
      url: '/api/communities/cmy_1/spaces/spc_1',
      payload: { name: 'New' },
    });

    expect(res.statusCode).toBe(404);
    expect(queries.getSpace).not.toHaveBeenCalled();
  });
});
