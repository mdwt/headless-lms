import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { Container } from '../../app/container.js';
import { registerAuth } from '../plugins/auth.js';
import { errorHandler } from '../plugins/error-handler.js';
import { coursesRoutes } from './courses.js';
import { mcpEndpoints } from '../../app/mcp-endpoints.js';
import { actorWith } from '@headless-lms/core/organizations';
import { resolvedCaller } from '../test-caller.js';

const ORG = { id: 'org_1', name: 'Acme', slug: 'acme', externalId: 'org_1' };
const OWNER = actorWith({ id: 'ou_owner', orgId: ORG.id, owner: true });
const orgUser = { id: 'ou_owner', orgId: ORG.id };
const calls: unknown[][] = [];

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
    listContent: async (...args: unknown[]) => {
      calls.push(args);
      return {
        rows: [{ id: 'crs_1', type: 'course', title: 'Wheel Throwing', status: 'published' }],
        total: 1,
        page: 1,
        pageSize: 20,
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
  registerAuth(app, container);
  await coursesRoutes(app, container);
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  calls.length = 0;
});

describe('content list route', () => {
  it('reads the type list, search and sort from the query', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/content?type=course,%20download&search=wheel&sort=-title&pageSize=50',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().rows).toEqual([
      { id: 'crs_1', type: 'course', title: 'Wheel Throwing', status: 'published' },
    ]);
    expect(calls[0]?.[0]).toEqual({
      page: 1,
      pageSize: 50,
      search: 'wheel',
      sort: '-title',
      type: ['course', 'download'],
    });
  });

  it('reads a list of ids, once each', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/content?ids=crs_1,dwn_2,crs_1' });
    expect(res.statusCode).toBe(200);
    expect(calls[0]?.[0]).toMatchObject({ ids: ['crs_1', 'dwn_2'] });
  });

  it('refuses a type it does not know, a sort it does not apply, a page over 100 and over 100 ids', async () => {
    const tooMany = Array.from({ length: 101 }, (_, i) => `crs_${i}`).join(',');
    for (const query of [
      'type=course,bundle',
      'sort=createdAt',
      'pageSize=101',
      `ids=${tooMany}`,
    ]) {
      const res = await app.inject({ method: 'GET', url: `/api/content?${query}` });
      expect(res.statusCode, query).toBe(400);
    }
    expect(calls).toEqual([]);
  });
});
