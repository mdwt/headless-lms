import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { commentsQueryAccess, type CommentsQueries } from '@headless-lms/core/discussion';
import { actorWith } from '@headless-lms/core/organizations';
import type { Actor } from '@headless-lms/core/shared/actor';
import { ConflictError, NotFoundError } from '@headless-lms/core/shared/errors';
import { guardQueries } from '@headless-lms/core/shared/queries';
import type { CommentModerationItem, CommentListItem } from '@headless-lms/core/types';
import type { Container } from '../../app/container.js';
import { mcpEndpoints } from '../../app/mcp-endpoints.js';
import { registerAuth } from '../plugins/auth.js';
import { errorHandler } from '../plugins/error-handler.js';
import { resolvedCaller, resolvesTo } from '../test-caller.js';
import { discussionRoutes } from './discussion.js';

const ORG = { id: 'org_1', name: 'Acme', slug: 'acme', externalId: 'org_1' };
const orgUser = { id: 'ou_sarah', orgId: ORG.id, status: 'active' };
const MODERATOR = actorWith({
  id: orgUser.id,
  orgId: ORG.id,
  content: { crs_1: ['courses:moderate'], cmy_1: ['communities:moderate'] },
});
const MEMBER = actorWith({ id: orgUser.id, orgId: ORG.id });
const NOBODY = { org: false, content: [] };
const MEMBER_SCOPE = {
  orgId: ORG.id,
  viewerId: orgUser.id,
  courses: { reads: NOBODY, moderates: NOBODY },
  communities: { reads: NOBODY, moderates: NOBODY },
};
const MODERATOR_SCOPE = {
  orgId: ORG.id,
  viewerId: orgUser.id,
  courses: {
    reads: { org: false, content: ['crs_1'] },
    moderates: { org: false, content: ['crs_1'] },
  },
  communities: { reads: NOBODY, moderates: { org: false, content: ['cmy_1'] } },
};
const AT = new Date('2026-11-11T10:00:00.000Z');
let actor: Actor = MEMBER;

const JAMES = {
  id: 'ou_james',
  firstName: 'James',
  lastName: 'Park',
  displayName: 'James Park',
  headline: null,
  image: null,
  imageAssetId: null,
  team: false,
  roleName: null,
};
const COMMENT: CommentListItem = {
  id: 'cmt_1',
  parentId: null,
  activity: { id: 'act_1', title: 'Greetings', courseId: 'crs_1', courseTitle: 'Spanish Basics' },
  post: null,
  author: JAMES,
  body: 'When do we use usted?',
  status: 'published',
  removedBy: null,
  reactions: { '👍': 2 },
  viewerReaction: '👍',
  mentions: [{ orgUserId: 'ou_emma', name: 'Emma Stone' }],
  editedAt: null,
  createdAt: AT,
  updatedAt: AT,
};
const EDITED: CommentListItem = { ...COMMENT, id: 'cmt_2', editedAt: AT };
const SHOWN = {
  ...COMMENT,
  createdAt: AT.toISOString(),
  updatedAt: AT.toISOString(),
};
const MODERATED: CommentModerationItem = {
  ...COMMENT,
  authorEmail: 'james@example.com',
  body: 'When do we use usted?',
  flags: [
    {
      id: 'crp_1',
      reporter: { ...JAMES, id: 'ou_emma', firstName: 'Emma', displayName: 'Emma Stone' },
      reason: 'Off topic',
      createdAt: AT,
    },
  ],
};
const SHOWN_MODERATED = {
  ...SHOWN,
  authorEmail: MODERATED.authorEmail,
  body: MODERATED.body,
  flags: MODERATED.flags.map((flag) => ({ ...flag, createdAt: AT.toISOString() })),
};
const CONFIG = { enabled: true, threaded: true, requireReview: false, reactions: true };
const COUNTS = { pending: 0, published: 1, removed: 0, flagged: 1 };

const calls: unknown[][] = [];

const port: CommentsQueries = {
  listActivityComments: async (activityId, query, scope) => {
    calls.push(['listActivityComments', activityId, query, scope]);
    return {
      rows: [COMMENT],
      total: 1,
      page: query.page,
      pageSize: query.pageSize,
      config: CONFIG,
    };
  },
  listPostComments: async (postId, query, scope) => {
    calls.push(['listPostComments', postId, query, scope]);
    return { rows: [COMMENT], total: 1, page: query.page, pageSize: query.pageSize };
  },
  listComments: async (query, scope) => {
    calls.push(['listComments', query, scope]);
    return {
      rows: [MODERATED],
      total: 1,
      page: query.page,
      pageSize: query.pageSize,
      counts: COUNTS,
    };
  },
  getComment: async (commentId, scope) => {
    calls.push(['getComment', commentId, scope]);
    if (commentId === EDITED.id) {
      return EDITED;
    }
    if (commentId !== COMMENT.id) {
      throw new NotFoundError('Comment', commentId);
    }
    return COMMENT;
  },
};

function command(name: string, result?: unknown) {
  return async (...args: unknown[]) => {
    calls.push([name, ...args.slice(0, -1)]);
    return result;
  };
}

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
    actorFor: async () => actor,
    ...resolvesTo(() => resolvedCaller(ORG, { id: 'usr_1' }, orgUser, actor)),
  },
  discussion: {
    postComment: command('postComment', COMMENT.id),
    edit: command('edit'),
    remove: command('remove'),
    restore: command('restore'),
    approve: async (commentId: string, ...rest: unknown[]) => {
      if (commentId === 'cmt_published') {
        throw new ConflictError('Only a comment awaiting review can be approved');
      }
      return command('approve')(commentId, ...rest);
    },
    setReaction: command('setReaction'),
    flag: command('flag', { id: 'crp_1' }),
    resolveFlags: command('resolveFlags'),
  },
  queries: { comments: guardQueries<CommentsQueries>(port, commentsQueryAccess) },
  identity: { getUserByExternalId: async () => ({ id: 'usr_1' }) },
  requestContext: { set: () => {} },
} as unknown as Container;

let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  registerAuth(app, container);
  app.addHook('onRequest', app.requireOrgSession);
  await discussionRoutes(app, container);
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  actor = MEMBER;
  calls.length = 0;
});

describe('comment lists', () => {
  it("pages an activity's comments with its settings", async () => {
    const res = await app.inject({ method: 'GET', url: '/api/activities/act_1/comments' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ rows: [SHOWN], total: 1, page: 1, pageSize: 20, config: CONFIG });
    expect(calls).toEqual([
      ['listActivityComments', 'act_1', { page: 1, pageSize: 20 }, MEMBER_SCOPE],
    ]);
  });

  it("pages a post's comments", async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/posts/pst_1/comments?page=2&pageSize=5',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ rows: [SHOWN], total: 1, page: 2, pageSize: 5 });
    expect(calls).toEqual([['listPostComments', 'pst_1', { page: 2, pageSize: 5 }, MEMBER_SCOPE]]);
  });

  it('lists the comments a moderator moderates, with every filter and the totals', async () => {
    actor = MODERATOR;
    const res = await app.inject({
      method: 'GET',
      url: '/api/comments?status=pending&flagged=false&courseId=crs_1&communityId=cmy_1&activityId=act_1&orgUserId=ou_james&search=%20usted%20&sort=-title&page=3&pageSize=10',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      rows: [SHOWN_MODERATED],
      total: 1,
      page: 3,
      pageSize: 10,
      counts: COUNTS,
    });
    expect(calls).toEqual([
      [
        'listComments',
        {
          page: 3,
          pageSize: 10,
          search: 'usted',
          sort: '-title',
          status: 'pending',
          flagged: false,
          courseId: 'crs_1',
          communityId: 'cmy_1',
          activityId: 'act_1',
          orgUserId: 'ou_james',
        },
        MODERATOR_SCOPE,
      ],
    ]);
  });

  it('refuses the moderation list to a caller who moderates nothing', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/comments' });

    expect(res.statusCode).toBe(403);
    expect(calls).toEqual([]);
  });

  it.each([
    '/api/comments?status=archived',
    '/api/comments?sort=activityTitle',
    '/api/comments?flagged=maybe',
    '/api/comments?reported=true&pageSize=500',
    '/api/activities/act_1/comments?pageSize=500',
    '/api/posts/pst_1/comments?page=0',
    '/api/posts/pst_1/comments?sort=createdAt',
  ])('answers 400 to %s', async (url) => {
    actor = MODERATOR;
    const res = await app.inject({ method: 'GET', url });

    expect(res.statusCode).toBe(400);
    expect(calls).toEqual([]);
  });
});

describe('comment commands', () => {
  it('creates a comment or a reply and answers 201 with the comment as the query reads it', async () => {
    const onActivity = await app.inject({
      method: 'POST',
      url: '/api/activities/act_1/comments',
      payload: { body: 'Thanks!', parentId: 'cmt_0' },
    });
    const onPost = await app.inject({
      method: 'POST',
      url: '/api/posts/pst_1/comments',
      payload: { body: 'Welcome!' },
    });

    expect([onActivity.statusCode, onPost.statusCode]).toEqual([201, 201]);
    expect(onActivity.json()).toEqual(SHOWN);
    expect(onPost.json()).toEqual(SHOWN);
    expect(calls).toEqual([
      ['postComment', { activityId: 'act_1', parentId: 'cmt_0', body: 'Thanks!' }],
      ['getComment', 'cmt_1', MEMBER_SCOPE],
      ['postComment', { postId: 'pst_1', parentId: null, body: 'Welcome!' }],
      ['getComment', 'cmt_1', MEMBER_SCOPE],
    ]);
  });

  it('refuses a comment or an edit that holds only spaces', async () => {
    const before = calls.length;
    const responses = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/activities/act_1/comments',
        payload: { body: '   ' },
      }),
      app.inject({ method: 'POST', url: '/api/posts/pst_1/comments', payload: { body: ' \n ' } }),
      app.inject({ method: 'PATCH', url: '/api/comments/cmt_2', payload: { body: '  ' } }),
    ]);

    expect(responses.map((res) => res.statusCode)).toEqual([400, 400, 400]);
    expect(calls).toHaveLength(before);
  });

  it('returns when an edited comment was edited', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/comments/cmt_2',
      payload: { body: 'Edited' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: 'cmt_2', editedAt: AT.toISOString() });
  });

  it('answers every command on a comment with the comment as the query reads it afterwards', async () => {
    const COMMENTS = '/api/comments/cmt_1';
    const commands = [
      { method: 'PATCH', url: COMMENTS, payload: { body: 'Edited' } },
      { method: 'POST', url: `${COMMENTS}/remove` },
      { method: 'POST', url: `${COMMENTS}/restore` },
      { method: 'POST', url: `${COMMENTS}/approve` },
      { method: 'PUT', url: `${COMMENTS}/reaction`, payload: { emoji: '🎉' } },
      { method: 'DELETE', url: `${COMMENTS}/reaction` },
      { method: 'POST', url: `${COMMENTS}/flags`, payload: { reason: 'Off topic' } },
      { method: 'POST', url: `${COMMENTS}/flags`, payload: {} },
      { method: 'POST', url: `${COMMENTS}/flags/resolve`, payload: { resolution: 'dismissed' } },
    ] as const;

    for (const request of commands) {
      const res = await app.inject(request);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(SHOWN);
    }
    const read = ['getComment', 'cmt_1', MEMBER_SCOPE];
    expect(calls).toEqual([
      ['edit', 'cmt_1', 'Edited'],
      read,
      ['remove', 'cmt_1'],
      read,
      ['restore', 'cmt_1'],
      read,
      ['approve', 'cmt_1'],
      read,
      ['setReaction', 'cmt_1', '🎉'],
      read,
      ['setReaction', 'cmt_1', null],
      read,
      ['flag', 'cmt_1', 'Off topic'],
      read,
      ['flag', 'cmt_1', ''],
      read,
      ['resolveFlags', 'cmt_1', 'dismissed'],
      read,
    ]);
  });

  it('answers 409 when approving a comment that is not awaiting review', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/comments/cmt_published/approve' });

    expect(res.statusCode).toBe(409);
    expect(calls).toEqual([]);
  });

  it.each([
    { method: 'PATCH', url: '/api/comments/cmt_1', payload: { status: 'published' } },
    {
      method: 'POST',
      url: '/api/comments/cmt_1/flags/resolve',
      payload: { resolution: 'removed' },
    },
    { method: 'POST', url: '/api/comments/cmt_1/flags/resolve', payload: {} },
    { method: 'PUT', url: '/api/comments/cmt_1/reaction', payload: {} },
    { method: 'POST', url: '/api/activities/act_1/comments', payload: { body: '' } },
    { method: 'POST', url: '/api/posts/pst_1/comments', payload: { body: 'Hi', replyTo: 'cmt_0' } },
  ] as const)('answers 400 to $method $url with $payload', async (request) => {
    const res = await app.inject(request);

    expect(res.statusCode).toBe(400);
    expect(calls).toEqual([]);
  });

  it('no longer serves the routes the comment routes replaced', async () => {
    const gone = [
      { method: 'GET', url: '/api/member/activities/act_1/comments' },
      { method: 'POST', url: '/api/member/activities/act_1/comments', payload: { body: 'Hi' } },
      { method: 'PATCH', url: '/api/member/comments/cmt_1', payload: { body: 'Hi' } },
      { method: 'DELETE', url: '/api/member/comments/cmt_1' },
      { method: 'PUT', url: '/api/member/comments/cmt_1/reaction', payload: { emoji: '🎉' } },
      { method: 'POST', url: '/api/member/comments/cmt_1/reports', payload: {} },
      { method: 'POST', url: '/api/member/comments/cmt_1/approve' },
      { method: 'DELETE', url: '/api/comments/cmt_1' },
      { method: 'DELETE', url: '/api/comments/cmt_1/reports' },
      { method: 'POST', url: '/api/comments/cmt_1/replies', payload: { body: 'Hi' } },
      { method: 'POST', url: '/api/communities/cmy_1/comments/cmt_1/remove' },
      { method: 'GET', url: '/api/member/posts/pst_1/comments' },
    ] as const;

    for (const request of gone) {
      expect((await app.inject(request)).statusCode).toBe(404);
    }
    expect(calls).toEqual([]);
  });
});
