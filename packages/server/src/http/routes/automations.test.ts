import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { actorWith } from '@headless-lms/core/organizations';
import { NotFoundError } from '@headless-lms/core/shared/errors';
import type { Container } from '../../app/container.js';
import { mcpEndpoints } from '../../app/mcp-endpoints.js';
import { registerAuth } from '../plugins/auth.js';
import { errorHandler } from '../plugins/error-handler.js';
import { resolvedCaller, resolvesTo } from '../test-caller.js';
import { automationsRoutes } from './automations.js';
import { webhooksRoutes } from './webhooks.js';

const ORG = { id: 'org_1', name: 'Acme', slug: 'acme', externalId: 'org_1' };
const USER = { id: 'usr_1', externalId: 'usr_1' };
const ORG_USER = { id: 'ou_sarah', orgId: ORG.id, userId: USER.id };
const ACTOR = actorWith({ id: ORG_USER.id, orgId: ORG.id, owner: true });
const calls: unknown[][] = [];
const emptyPage = { rows: [], total: 0, page: 1, pageSize: 20 };

const container = {
  mcp: mcpEndpoints({
    authBaseURL: 'https://lms.example.com',
    adminAppUrl: 'https://admin.example.com',
  }),
  requestContext: { set: () => {} },
  auth: {
    verify: async () => ({
      user: { id: 'usr_1', email: 'a@b.c' },
      session: { activeOrganizationId: ORG.id },
    }),
  },
  organizations: {
    getByExternalId: async () => ORG,
    getOrgUser: async () => ORG_USER,
    actorFor: async () => ACTOR,
    ...resolvesTo(() => resolvedCaller(ORG, USER, ORG_USER, ACTOR)),
  },
  identity: { getUserByExternalId: async () => USER },
  automations: {},
  queries: {
    automations: {
      listAutomations: async (query: unknown, actor: unknown) => {
        calls.push(['listAutomations', query, actor]);
        return { ...emptyPage, ...(query as object) };
      },
      listWebhooks: async (query: unknown, actor: unknown) => {
        calls.push(['listWebhooks', query, actor]);
        return { ...emptyPage, ...(query as object) };
      },
      listAutomationRuns: async (id: string, query: unknown, actor: unknown) => {
        calls.push(['listAutomationRuns', id, query, actor]);
        if (id === 'atm_missing') {
          throw new NotFoundError('Automation', id);
        }
        return { ...emptyPage, ...(query as object) };
      },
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
  await automationsRoutes(app, container);
  await webhooksRoutes(app, container);
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  calls.length = 0;
});

describe('the workflow and webhook lists', () => {
  it('pass the search, filters, sort and page of workflows to the query', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/automations?search=%20welcome%20&enabled=false&trigger=user.created,progress.completed&trigger=entitlement.created&sort=-steps&page=2&pageSize=5',
    });

    expect(res.statusCode).toBe(200);
    expect(calls).toEqual([
      [
        'listAutomations',
        {
          page: 2,
          pageSize: 5,
          search: 'welcome',
          enabled: false,
          trigger: ['user.created', 'progress.completed', 'entitlement.created'],
          sort: '-steps',
        },
        ACTOR,
      ],
    ]);
  });

  it('pass the search, filters, sort and page of webhooks to the query', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/automations/webhooks?enabled=true&event=user.created&sort=url',
    });

    expect(res.statusCode).toBe(200);
    expect(calls).toEqual([
      [
        'listWebhooks',
        { page: 1, pageSize: 20, enabled: true, event: ['user.created'], sort: 'url' },
        ACTOR,
      ],
    ]);
  });

  it.each([
    '/api/automations?sort=color',
    '/api/automations?enabled=maybe',
    '/api/automations/webhooks?sort=name',
    '/api/automations/webhooks?pageSize=500',
  ])('answers 400 to %s', async (url) => {
    const res = await app.inject({ method: 'GET', url });

    expect(res.statusCode).toBe(400);
    expect(calls).toEqual([]);
  });

  it('answers 400 for an oversized workflow name or webhook description', async () => {
    const workflow = await app.inject({
      method: 'POST',
      url: '/api/automations',
      payload: {
        name: 'n'.repeat(201),
        triggers: ['entitlement.created'],
        actions: [{ type: 'sendEmail', input: {} }],
      },
    });
    const webhook = await app.inject({
      method: 'POST',
      url: '/api/automations/webhooks',
      payload: {
        url: 'https://hooks.example.com/in',
        events: ['entitlement.created'],
        description: 'd'.repeat(1001),
      },
    });
    expect(workflow.statusCode).toBe(400);
    expect(webhook.statusCode).toBe(400);
    expect(calls).toEqual([]);
  });

  it('answers 400 for an empty or oversized webhook url', async () => {
    for (const url of ['', `${'a'.repeat(200_000)}`]) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/automations/webhooks',
        payload: { url, events: ['entitlement.created'] },
      });
      expect(res.statusCode, url.length.toString()).toBe(400);
    }
    expect(calls).toEqual([]);
  });

  it('answers 404 when the organization has neither the automation nor a run of it', async () => {
    const missing = await app.inject({
      method: 'GET',
      url: '/api/automations/atm_missing/runs',
    });
    expect(missing.statusCode).toBe(404);
    const present = await app.inject({
      method: 'GET',
      url: '/api/automations/atm_1/runs',
    });
    expect(present.statusCode).toBe(200);
    expect(present.json()).toMatchObject({ rows: [], total: 0 });
  });
});
