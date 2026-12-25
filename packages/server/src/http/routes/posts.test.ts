import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { actorWith } from '@headless-lms/core/organizations';
import { ConflictError, NotFoundError, UnavailableError } from '@headless-lms/core/shared/errors';
import type { Container } from '../../app/container.js';
import { mcpEndpoints } from '../../app/mcp-endpoints.js';
import { registerAuth } from '../plugins/auth.js';
import { errorHandler } from '../plugins/error-handler.js';
import { FlagsPage, PostDetail } from '../schemas/index.js';
import { resolvedCaller, resolvesTo } from '../test-caller.js';
import { postsRoutes } from './posts.js';

const ORG = { id: 'org_1', name: 'Acme', slug: 'acme', externalId: 'org_1' };
const ORG_USER = { id: 'ou_james', orgId: ORG.id, userId: 'usr_1' };
const ACTOR = actorWith({
  id: ORG_USER.id,
  orgId: ORG.id,
  content: { cmy_1: ['communities:moderate'] },
});
const AT = '2026-10-29T12:00:00.000Z';
const calls: { method: string; args: unknown[] }[] = [];

const person = (id: string, firstName: string) => ({
  id,
  firstName,
  lastName: null,
  displayName: firstName,
  headline: null,
  image: null,
  imageAssetId: null,
  team: false,
  roleName: null,
});

const POST = {
  orgId: ORG.id,
  id: 'pst_1',
  communityId: 'cmy_1',
  spaceId: 'spc_1',
  space: { id: 'spc_1', name: 'General' },
  orgUserId: 'ou_emma',
  author: person('ou_emma', 'Emma'),
  topicId: null,
  title: 'Welcome',
  body: 'Hola',
  extra: {},
  coverAssetId: null,
  coverUrl: null,
  status: 'published',
  scheduledAt: null,
  publishedAt: AT,
  removedBy: null,
  pinned: false,
  commentsClosed: null,
  reactionsEnabled: null,
  assets: {},
  reactions: { '👍': 2 },
  viewerReaction: null,
  commentCount: 1,
  subscription: null,
  bookmarked: false,
  mentions: [],
  createdAt: AT,
  updatedAt: AT,
};

const FLAGS = {
  rows: [
    {
      type: 'post',
      item: {
        id: 'pst_1',
        title: 'Welcome',
        body: 'Hola <@ou_emma>',
        status: 'published',
        author: person('ou_emma', 'Emma'),
        mentions: [{ orgUserId: 'ou_emma', name: 'Emma' }],
        createdAt: AT,
      },
      space: { id: 'spc_1', name: 'General' },
      flags: [
        { id: 'pfl_1', reporter: person('ou_oliver', 'Oliver'), reason: 'rude', createdAt: AT },
        { id: 'pfl_2', reporter: person('ou_noah', 'Noah'), reason: '', createdAt: AT },
      ],
      flaggedAt: AT,
    },
    {
      type: 'message',
      item: {
        id: 'msg_1',
        body: 'Or else',
        deletedAt: null,
        attachments: [{ assetId: 'ast_1', url: 'https://files.test/ast_1' }],
        author: person('ou_oliver', 'Oliver'),
        mentions: [],
        createdAt: AT,
      },
      chat: { id: 'cht_1', kind: 'direct', lockedAt: null, participantCount: 2 },
      flags: [{ id: 'mfl_1', reporter: person('ou_emma', 'Emma'), reason: '', createdAt: AT }],
      flaggedAt: AT,
    },
  ],
  total: 2,
  page: 1,
  pageSize: 20,
  counts: { post: 1, comment: 0, message: 1 },
};

const STORED = { id: 'pst_1', status: 'published' };
const POST_FLAG = {
  orgId: ORG.id,
  id: 'pfl_2',
  postId: 'pst_1',
  orgUserId: ORG_USER.id,
  reason: 'spam',
  resolvedAt: null,
  resolution: null,
  resolvedBy: null,
  createdAt: AT,
  updatedAt: AT,
};

function record(method: string, result: unknown = undefined) {
  return async (...args: unknown[]) => {
    calls.push({ method, args });
    if (args[0] === 'pst_gone') {
      throw new NotFoundError('Post', 'pst_gone');
    }
    return result;
  };
}

const commands = [
  'update',
  'submit',
  'approve',
  'remove',
  'restore',
  'pin',
  'unpin',
  'closeComments',
  'openComments',
  'setReactions',
] as const;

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
    ...resolvesTo(() => resolvedCaller(ORG, { id: 'usr_1' }, ORG_USER, ACTOR)),
  },
  identity: { getUserByExternalId: async () => ({ id: 'usr_1' }) },
  queries: {
    posts: {
      listPosts: record('listPosts', { rows: [POST], total: 1, page: 2, pageSize: 5 }),
      getPost: record('getPost', POST),
    },
    flags: { listFlags: record('listFlags', FLAGS) },
  },
  posts: {
    create: record('create', { id: 'pst_new', status: 'draft' }),
    ...Object.fromEntries(commands.map((name) => [name, record(name, STORED)])),
    remove: async (...args: unknown[]) =>
      args[0] === 'pst_draft'
        ? (calls.push({ method: 'remove', args }), null)
        : record('remove', STORED)(...args),
    unschedule: async (...args: unknown[]) => {
      calls.push({ method: 'unschedule', args });
      throw new ConflictError('This post is not scheduled');
    },
    schedule: async (...args: unknown[]) => {
      calls.push({ method: 'schedule', args });
      throw new UnavailableError('The post could not be scheduled; try again', {
        postId: 'pst_1',
      });
    },
    setReaction: record('setReaction'),
    bookmark: record('bookmark'),
    unbookmark: record('unbookmark'),
    flag: record('flag', POST_FLAG),
    resolveFlags: record('resolveFlags'),
  },
  subscriptions: { setPost: record('setPost') },
  discussion: {},
} as unknown as Container;

let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  registerAuth(app, container);
  app.addHook('onRequest', app.requireOrgSession);
  await postsRoutes(app, container);
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  calls.length = 0;
});

function last(method: string) {
  return calls.filter((call) => call.method === method).at(-1)?.args;
}

describe('post routes', () => {
  it('lists the posts of a community through the query, with every filter read from the query string', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/communities/cmy_1/posts?page=2&pageSize=5&sort=-createdAt&spaceId=spc_1&topicId=top_1&author=me&bookmarked=true&flagged=false&status=pending,removed,draft',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ rows: [POST], total: 1, page: 2, pageSize: 5 });
    expect(last('listPosts')).toEqual([
      'cmy_1',
      {
        page: 2,
        pageSize: 5,
        sort: '-createdAt',
        spaceId: 'spc_1',
        topicId: 'top_1',
        author: 'me',
        bookmarked: true,
        flagged: false,
        status: ['pending', 'removed', 'draft'],
      },
      ACTOR,
    ]);
    expect(calls).toHaveLength(1);
  });

  it('pages from the first page of 20 when the query string is empty', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/communities/cmy_1/posts' });
    expect(res.statusCode).toBe(200);
    expect(last('listPosts')).toEqual(['cmy_1', { page: 1, pageSize: 20 }, ACTOR]);
  });

  it('takes several statuses from a repeated parameter', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/communities/cmy_1/posts?status=pending&status=removed',
    });
    expect(res.statusCode).toBe(200);
    expect(last('listPosts')).toEqual([
      'cmy_1',
      { page: 1, pageSize: 20, status: ['pending', 'removed'] },
      ACTOR,
    ]);
  });

  it.each(['sort=title', 'status=archived', 'bookmarked=maybe', 'pageSize=101', 'search=hola'])(
    'refuses the query string %s',
    async (query) => {
      const res = await app.inject({ method: 'GET', url: `/api/communities/cmy_1/posts?${query}` });
      expect(res.statusCode).toBe(400);
      expect(calls).toHaveLength(0);
    },
  );

  it('reads one post through the query, and its response is the post schema', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/posts/pst_1' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(POST);
    expect(PostDetail.parse(res.json())).toMatchObject({ id: 'pst_1', publishedAt: new Date(AT) });
    expect(calls).toEqual([{ method: 'getPost', args: ['pst_1', ACTOR] }]);
  });

  it('answers 404 for a post the query does not return', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/posts/pst_gone' });
    expect(res.statusCode).toBe(404);
  });

  it('creates a post in the space of the body, then reads it back through the query', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/communities/cmy_1/posts',
      payload: {
        spaceId: 'spc_1',
        title: 'Welcome',
        body: 'Hola',
        topicId: null,
        coverAssetId: null,
        mode: 'draft',
        scheduledAt: null,
      },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual(POST);
    expect(calls.map((call) => call.method)).toEqual(['create', 'getPost']);
    expect(last('create')).toEqual([
      {
        communityId: 'cmy_1',
        spaceId: 'spc_1',
        title: 'Welcome',
        body: 'Hola',
        topicId: null,
        extra: {},
        coverAssetId: null,
        mode: 'draft',
        scheduledAt: null,
      },
      ACTOR,
    ]);
    expect(last('getPost')).toEqual(['pst_new', ACTOR]);
  });

  it('creates a draft when topic, cover and schedule are omitted', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/communities/cmy_1/posts',
      payload: {
        spaceId: 'spc_1',
        title: 'Welcome',
        body: 'Hola',
        mode: 'draft',
      },
    });
    expect(res.statusCode).toBe(201);
    expect(last('create')).toEqual([
      {
        communityId: 'cmy_1',
        spaceId: 'spc_1',
        title: 'Welcome',
        body: 'Hola',
        topicId: null,
        extra: {},
        coverAssetId: null,
        mode: 'draft',
        scheduledAt: null,
      },
      ACTOR,
    ]);
  });

  it.each([
    ['PATCH', '/api/posts/pst_1', { title: 'Hi' }, 'update', ['pst_1', { title: 'Hi' }, ACTOR]],
    ['POST', '/api/posts/pst_1/submit', undefined, 'submit', ['pst_1', ACTOR]],
    ['POST', '/api/posts/pst_1/approve', undefined, 'approve', ['pst_1', ACTOR]],
    ['POST', '/api/posts/pst_1/remove', undefined, 'remove', ['pst_1', ACTOR]],
    ['POST', '/api/posts/pst_1/restore', undefined, 'restore', ['pst_1', ACTOR]],
    ['POST', '/api/posts/pst_1/pin', undefined, 'pin', ['pst_1', ACTOR]],
    ['POST', '/api/posts/pst_1/unpin', undefined, 'unpin', ['pst_1', ACTOR]],
    ['POST', '/api/posts/pst_1/comments/close', undefined, 'closeComments', ['pst_1', ACTOR]],
    ['POST', '/api/posts/pst_1/comments/open', undefined, 'openComments', ['pst_1', ACTOR]],
    [
      'PUT',
      '/api/posts/pst_1/reaction-policy',
      { enabled: false },
      'setReactions',
      ['pst_1', false, ACTOR],
    ],
    ['PUT', '/api/posts/pst_1/reaction', { emoji: '👍' }, 'setReaction', ['pst_1', '👍', ACTOR]],
    ['DELETE', '/api/posts/pst_1/reaction', undefined, 'setReaction', ['pst_1', null, ACTOR]],
  ] as const)(
    '%s %s runs the command, then answers the post read through the query',
    async (method, url, payload, command, args) => {
      const res = await app.inject({ method, url, ...(payload && { payload }) });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(POST);
      expect(calls).toEqual([
        { method: command, args },
        { method: 'getPost', args: ['pst_1', ACTOR] },
      ]);
    },
  );

  it('answers 204 without reading the post when the author’s draft was deleted', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/posts/pst_draft/remove' });
    expect(res.statusCode).toBe(204);
    expect(res.body).toBe('');
    expect(calls).toEqual([{ method: 'remove', args: ['pst_draft', ACTOR] }]);
  });

  it('does not read the post when the command refuses', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/posts/pst_gone/approve' });
    expect(res.statusCode).toBe(404);
    expect(calls.map((call) => call.method)).toEqual(['approve']);
  });

  it('answers 409 when a post to unschedule is not scheduled', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/posts/pst_1/unschedule' });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'conflict', message: 'This post is not scheduled' });
    expect(last('unschedule')).toEqual(['pst_1', ACTOR]);
  });

  it('answers 503 with the post id when the scheduled time could not be set', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/posts/pst_1/schedule',
      payload: { scheduledAt: '2030-01-01T09:00:00Z' },
    });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      error: 'unavailable',
      message: 'The post could not be scheduled; try again',
      details: { postId: 'pst_1' },
    });
    expect(last('schedule')).toEqual(['pst_1', new Date('2030-01-01T09:00:00Z'), ACTOR]);
  });

  it('bookmarks, removes the bookmark and sets the subscription with no body in the answer', async () => {
    const bookmarked = await app.inject({ method: 'POST', url: '/api/posts/pst_1/bookmark' });
    const cleared = await app.inject({ method: 'DELETE', url: '/api/posts/pst_1/bookmark' });
    const followed = await app.inject({
      method: 'PUT',
      url: '/api/posts/pst_1/subscription',
      payload: { state: 'following' },
    });
    expect([bookmarked.statusCode, cleared.statusCode, followed.statusCode]).toEqual([
      204, 204, 204,
    ]);
    expect(last('bookmark')).toEqual(['pst_1', ACTOR]);
    expect(last('unbookmark')).toEqual(['pst_1', ACTOR]);
    expect(last('setPost')).toEqual(['pst_1', { state: 'following' }, ACTOR]);
  });

  it('flags a post and answers the post read through the query', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/posts/pst_1/flags',
      payload: { reason: ' spam ' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(POST);
    expect(calls).toEqual([
      { method: 'flag', args: ['pst_1', 'spam', ACTOR] },
      { method: 'getPost', args: ['pst_1', ACTOR] },
    ]);
  });

  it('accepts only a dismissal when resolving the flags on a post', async () => {
    const dismissed = await app.inject({
      method: 'POST',
      url: '/api/posts/pst_1/flags/resolve',
      payload: { resolution: 'dismissed' },
    });
    expect(dismissed.statusCode).toBe(200);
    expect(dismissed.json()).toEqual(POST);
    expect(calls).toEqual([
      { method: 'resolveFlags', args: ['pst_1', 'dismissed', ACTOR] },
      { method: 'getPost', args: ['pst_1', ACTOR] },
    ]);
    const removed = await app.inject({
      method: 'POST',
      url: '/api/posts/pst_1/flags/resolve',
      payload: { resolution: 'removed' },
    });
    expect(removed.statusCode).toBe(400);
  });

  it('no longer serves the feeds, the own posts, the bookmarks or the post commands under /api/member', async () => {
    for (const [method, url] of [
      ['GET', '/api/member/communities/cmy_1/feed'],
      ['GET', '/api/member/communities/cmy_1/spaces/spc_1/feed'],
      ['GET', '/api/member/communities/cmy_1/own-posts'],
      ['GET', '/api/member/communities/cmy_1/bookmarks'],
      ['GET', '/api/member/posts/pst_1'],
      ['PATCH', '/api/member/posts/pst_1'],
      ['POST', '/api/member/communities/cmy_1/spaces/spc_1/posts'],
      ['POST', '/api/member/posts/pst_1/submit'],
      ['POST', '/api/member/posts/pst_1/pin'],
      ['PUT', '/api/member/posts/pst_1/reaction'],
      ['POST', '/api/member/posts/pst_1/bookmark'],
      ['POST', '/api/member/posts/pst_1/flags'],
      ['POST', '/api/communities/cmy_1/spaces/spc_1/posts'],
      ['PUT', '/api/posts/pst_1/reactions'],
    ] as const) {
      const res = await app.inject({ method, url });
      expect(res.statusCode, url).toBe(404);
    }
  });
});

describe('flag list route', () => {
  it('lists the open flags of a community through the query, with the filters of the query string', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/communities/cmy_1/flags?type=comment&spaceId=spc_1&itemId=pst_1&page=3&pageSize=10',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(FLAGS);
    expect(FlagsPage.parse(res.json()).rows.map((row) => row.type)).toEqual(['post', 'message']);
    expect(calls).toEqual([
      {
        method: 'listFlags',
        args: [
          'cmy_1',
          { type: 'comment', spaceId: 'spc_1', itemId: 'pst_1', page: 3, pageSize: 10 },
          ACTOR,
        ],
      },
    ]);
  });

  it.each(['type=chat', 'sort=createdAt', 'pageSize=0'])(
    'refuses the query string %s',
    async (query) => {
      const res = await app.inject({ method: 'GET', url: `/api/communities/cmy_1/flags?${query}` });
      expect(res.statusCode).toBe(400);
      expect(calls).toHaveLength(0);
    },
  );
});
