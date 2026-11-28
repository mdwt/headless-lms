import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { Container } from '../../app/container.js';
import { registerAuth } from '../plugins/auth.js';
import { errorHandler } from '../plugins/error-handler.js';
import { activitiesRoutes } from './activities.js';
import { communitiesRoutes } from './communities.js';
import { downloadsRoutes } from './downloads.js';
import { eventsRoutes } from './events.js';
import { memberEventsRoutes } from './member/events.js';
import { mcpEndpoints } from '../../app/mcp-endpoints.js';
import { actorWith } from '@headless-lms/core/organizations';
import { resolvedCaller } from '../test-caller.js';

const ORG = { id: 'org_1', name: 'Acme', slug: 'acme', externalId: 'org_1' };
const OWNER = actorWith({ id: 'ou_owner', orgId: ORG.id, owner: true });
const orgUser = { id: 'ou_owner', orgId: ORG.id };
const AT = new Date('2026-11-01T00:00:00.000Z');
const calls: [string, ...unknown[]][] = [];

function record(name: string, result: unknown) {
  return async (...args: unknown[]) => {
    calls.push([name, ...args.slice(0, -1)]);
    return result;
  };
}

function last(name: string): unknown[] | undefined {
  return calls
    .filter(([call]) => call === name)
    .at(-1)
    ?.slice(1);
}

const file = {
  orgId: ORG.id,
  assetId: 'ast_1',
  seq: 0,
  displayName: null,
  filename: 'workbook.pdf',
  contentType: 'application/pdf',
  size: 2048,
  url: 'https://files.test/ast_1',
  createdAt: AT,
  updatedAt: AT,
};
const page = <T>(rows: T[]) => ({ rows, total: rows.length, page: 1, pageSize: 20 });
const downloadFile = { ...file, id: 'dla_1', downloadId: 'dwn_1' };
const eventFile = { ...file, id: 'eva_1', eventId: 'evn_1' };
const activityAsset = {
  orgId: ORG.id,
  id: 'aca_1',
  activityId: 'act_1',
  assetId: 'ast_1',
  seq: 0,
  createdAt: AT,
  updatedAt: AT,
};
const space = {
  orgId: ORG.id,
  id: 'spc_1',
  communityId: 'cmy_1',
  name: 'Questions',
  description: '',
  seq: 0,
  accessRule: 'all_members',
  capacity: null,
  settings: { comments: true, reactions: true, requireReview: false },
  coverAssetId: null,
  backgroundAssetId: null,
  iconAssetId: null,
  createdAt: AT,
  updatedAt: AT,
  topics: [],
  links: [],
  coverUrl: null,
  backgroundUrl: null,
  iconUrl: null,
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
    listCourseActivityAssets: record('listCourseActivityAssets', page([activityAsset])),
    listSpacePage: record('listSpacePage', page([space])),
  },
  reporting: {
    admin: {
      downloadFiles: record('downloadFiles', page([downloadFile])),
      eventFiles: record('eventFiles', page([eventFile])),
    },
    member: {
      eventFiles: record('memberEventFiles', page([eventFile])),
    },
  },
} as unknown as Container;

let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  registerAuth(app, container);
  await activitiesRoutes(app, container);
  await app.register(async (instance) => {
    instance.addHook('onRequest', instance.requireOrgSession);
    await communitiesRoutes(instance, container);
  });
  await downloadsRoutes(app, container);
  await eventsRoutes(app, container);
  await memberEventsRoutes(app, container);
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  calls.length = 0;
});

const lists = [
  {
    url: '/api/downloads/dwn_1/assets',
    call: 'downloadFiles',
    id: 'dwn_1',
    sorts: ['position', '-name', 'size', '-createdAt'],
    row: downloadFile,
  },
  {
    url: '/api/events/evn_1/assets',
    call: 'eventFiles',
    id: 'evn_1',
    sorts: ['-position', 'name', '-size', 'createdAt'],
    row: eventFile,
  },
  {
    url: '/api/member/events/evn_1/assets',
    call: 'memberEventFiles',
    id: 'evn_1',
    sorts: ['position', 'name'],
    row: eventFile,
  },
  {
    url: '/api/courses/crs_1/activity-assets',
    call: 'listCourseActivityAssets',
    id: 'crs_1',
    sorts: ['position', '-createdAt'],
    row: activityAsset,
  },
  {
    url: '/api/communities/cmy_1/spaces',
    call: 'listSpacePage',
    id: 'cmy_1',
    sorts: ['position', '-name', 'createdAt', '-updatedAt'],
    row: space,
  },
];

describe.each(lists)('$url', ({ url, call, id, sorts, row }) => {
  it('serves a page, from the first page of 20 by default', async () => {
    const res = await app.inject({ method: 'GET', url });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      ...page([JSON.parse(JSON.stringify(row))]),
    });
    expect(last(call)).toEqual([id, { page: 1, pageSize: 20 }]);
  });

  it('passes page, search and every sort of its set', async () => {
    for (const sort of sorts) {
      const res = await app.inject({
        method: 'GET',
        url: `${url}?page=2&pageSize=5&search=glaze&sort=${encodeURIComponent(sort)}`,
      });
      expect(res.statusCode, sort).toBe(200);
      expect(last(call)).toEqual([id, { page: 2, pageSize: 5, search: 'glaze', sort }]);
    }
  });

  it('refuses an unknown sort, an unknown parameter and a page size over 100', async () => {
    for (const query of ['sort=title', 'sort=-seq', 'limit=5', 'pageSize=101', 'page=0']) {
      const res = await app.inject({ method: 'GET', url: `${url}?${query}` });
      expect(res.statusCode, query).toBe(400);
    }
    expect(last(call)).toBeUndefined();
  });
});
