import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { Container } from '../../../app/container.js';
import { registerAuth } from '../../plugins/auth.js';
import { errorHandler } from '../../plugins/error-handler.js';
import { memberCommentsRoutes } from './comments.js';
import { memberPostRoutes } from './posts.js';
import { memberChatRoutes } from './chats.js';
import { mcpEndpoints } from '../../../app/mcp-endpoints.js';
import { actorWith } from '@headless-lms/core/organizations';
import { resolvedCaller } from '../../test-caller.js';

const ORG = { id: 'org_1', name: 'Acme', slug: 'acme', externalId: 'org_1' };
const ORG_USER = { id: 'ou_mod', orgId: ORG.id, userId: 'usr_1' };
const ACTOR = actorWith({ id: ORG_USER.id, orgId: ORG.id });
let orgUser: typeof ORG_USER | null = ORG_USER;
const calls: { method: string; args: unknown[] }[] = [];

const AT = '2026-10-29T12:00:00.000Z';
const COMMENT = {
  id: 'cmt_1',
  orgId: ORG.id,
  activityId: 'act_1',
  postId: null,
  communityId: null,
  parentId: null,
  orgUserId: 'ou_sarah',
  body: 'Hi',
  status: 'published',
  removedBy: null,
  createdAt: AT,
  updatedAt: AT,
};
const COMMENT_VIEW = {
  id: 'cmt_1',
  activityId: 'act_1',
  postId: null,
  communityId: null,
  parentId: null,
  author: {
    id: 'ou_sarah',
    firstName: 'Sarah',
    lastName: null,
    displayName: null,
    headline: null,
    image: null,
    imageAssetId: null,
    imageUrl: null,
    team: false,
    roleName: null,
  },
  body: 'Hi',
  status: 'published',
  removedBy: null,
  reactions: {},
  mentions: [],
  createdAt: AT,
  updatedAt: AT,
};

function record(method: string, result: unknown) {
  return async (...args: unknown[]) => {
    calls.push({ method, args });
    return result;
  };
}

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
    getOrgUser: async () => orgUser,
    actorFor: async () => ACTOR,
    resolveCaller: async () => resolvedCaller(ORG, { id: 'usr_1' }, orgUser, ACTOR),
  },
  identity: { getUserByExternalId: async () => ({ id: 'usr_1' }) },
  discussion: {
    resolveReports: record('resolveReports', undefined),
    restore: record('restoreComment', COMMENT_VIEW),
    approve: record('approveComment', COMMENT),
  },
  chats: { messageQueue: record('messageQueue', { entries: [] }) },
} as unknown as Container;

let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  registerAuth(app, container);
  await memberCommentsRoutes(app, container);
  await memberPostRoutes(app, container);
  await memberChatRoutes(app, container);
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

function last(method: string) {
  return calls.filter((call) => call.method === method).at(-1)?.args;
}

describe('member comment routes', () => {
  it('lets a member route dismiss the flags on a comment', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/member/comments/cmt_1/flags/resolve',
      payload: { resolution: 'dismissed' },
    });
    expect(res.statusCode).toBe(204);
    expect(last('resolveReports')).toEqual(['cmt_1', 'any', ACTOR]);
  });

  it('restores and approves a comment from the member app', async () => {
    const restored = await app.inject({
      method: 'POST',
      url: '/api/member/comments/cmt_1/restore',
    });
    const approved = await app.inject({
      method: 'POST',
      url: '/api/member/comments/cmt_1/approve',
    });
    expect([restored.statusCode, approved.statusCode]).toEqual([200, 200]);
    expect(restored.json()).toMatchObject({ id: 'cmt_1', author: { team: false, roleName: null } });
    expect(last('restoreComment')).toEqual(['cmt_1', 'any', ACTOR]);
    expect(last('approveComment')).toEqual(['cmt_1', ACTOR]);
  });

  it('answers 401 to a signed-in person who is not in the organization', async () => {
    orgUser = null;
    try {
      const res = await app.inject({ method: 'GET', url: '/api/member/posts/pst_1/comments' });
      expect(res.statusCode).toBe(401);
    } finally {
      orgUser = ORG_USER;
    }
  });
});
