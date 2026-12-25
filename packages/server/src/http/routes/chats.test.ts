import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { ForbiddenError, NotFoundError, UnavailableError } from '@headless-lms/core/shared/errors';
import { guardQueries } from '@headless-lms/core/shared/queries';
import { actorWith } from '@headless-lms/core/organizations';
import {
  chatsQueryAccess,
  type ChatLiveEvent,
  type ChatsQueries,
} from '@headless-lms/core/discussion';
import type { ChatDetail, MessageDetail } from '@headless-lms/core/types';
import type { Container } from '../../app/container.js';
import { registerAuth } from '../plugins/auth.js';
import { errorHandler } from '../plugins/error-handler.js';
import { mcpEndpoints } from '../../app/mcp-endpoints.js';
import { chatRoutes } from './chats.js';
import { communitiesRoutes } from './communities.js';
import { communityModerationRoutes } from './community-moderation.js';
import { resolvedCaller, resolvesTo } from '../test-caller.js';

const ORG = { id: 'org_1', name: 'Spanish in 90 Days', slug: 'spanish', externalId: 'org_1' };
const USER = { id: 'usr_sarah', externalId: 'usr_sarah' };
const ORG_USER = { id: 'ou_sarah', orgId: ORG.id, userId: USER.id };
const ACTOR = actorWith({
  id: ORG_USER.id,
  orgId: ORG.id,
  content: { cmy_1: ['communities:moderate'], cmy_2: ['communities:read'] },
});
const SCOPE = {
  orgId: ORG.id,
  viewerId: ORG_USER.id,
  communities: {
    reads: { org: false, content: ['cmy_2'] },
    moderates: { org: false, content: ['cmy_1'] },
  },
};
const AT = new Date('2026-11-05T09:00:00.000Z');
const SARAH = {
  id: 'ou_sarah',
  firstName: 'Sarah',
  lastName: null,
  displayName: 'Sarah',
  headline: null,
  image: null,
  imageAssetId: null,
  team: true,
  roleName: 'Moderator',
};
const CHAT: ChatDetail = {
  id: 'cht_1',
  communityId: 'cmy_1',
  kind: 'direct',
  status: 'open',
  createdBy: 'ou_sarah',
  lockedAt: null,
  lockedBy: null,
  createdAt: AT,
  updatedAt: AT,
  participants: [SARAH],
  request: false,
  lastReadMessageId: null,
  unread: 2,
  subscription: { state: 'muted', mutedUntil: null },
  lastMessage: { id: 'msg_1', orgUserId: 'ou_sarah', body: 'Hola', createdAt: AT, deletedAt: null },
};
const MESSAGE: MessageDetail = {
  id: 'msg_1',
  communityId: 'cmy_1',
  chatId: 'cht_1',
  orgUserId: 'ou_sarah',
  body: 'Hola',
  replyToId: null,
  clientId: null,
  editedAt: null,
  deletedAt: null,
  createdAt: AT,
  updatedAt: AT,
  sender: SARAH,
  attachments: [{ assetId: 'ast_1', url: 'https://files.test/ast_1' }],
  reactions: { '👍': 1 },
  viewerReaction: '👍',
  mentions: [{ orgUserId: 'ou_james', name: 'James Park' }],
};
const at = AT.toISOString();
const SHOWN_CHAT = {
  ...CHAT,
  createdAt: at,
  updatedAt: at,
  lastMessage: { ...CHAT.lastMessage, createdAt: at },
};
const SHOWN_MESSAGE = {
  ...MESSAGE,
  createdAt: at,
  updatedAt: at,
};
const ROW = { id: 'cht_1', communityId: 'cmy_1' };

const calls: { method: string; args: unknown[] }[] = [];
let session: { user: { id: string }; session: { activeOrganizationId: string } } | null;
let watched: (() => Promise<AsyncIterable<ChatLiveEvent>>) | null;

async function* events(list: ChatLiveEvent[]): AsyncIterable<ChatLiveEvent> {
  yield* list;
}

function record<Result>(method: string, result: Result) {
  return async (...args: unknown[]): Promise<Result> => {
    calls.push({ method, args });
    if (args.includes('missing')) {
      throw new NotFoundError('Chat', 'missing');
    }
    return result;
  };
}

const port: ChatsQueries = {
  listChats: record('listChats', {
    rows: [CHAT],
    total: 1,
    page: 1,
    pageSize: 20,
    unread: 3,
    requests: 1,
  }),
  getChat: record('getChat', CHAT),
  listMessages: record('listMessages', { rows: [MESSAGE], total: 1, page: 1, pageSize: 20 }),
  getMessage: record('getMessage', MESSAGE),
  getChatStates: record('getChatStates', { unread: { unread: 0, requests: 0 }, chats: [] }),
  listBlocks: record('listBlocks', {
    rows: [{ person: { ...SARAH, id: 'ou_james', team: false, roleName: null }, createdAt: AT }],
    total: 1,
    page: 1,
    pageSize: 20,
  }),
};

const container = {
  mcp: mcpEndpoints({
    authBaseURL: 'https://lms.example.com',
    adminAppUrl: 'https://admin.example.com',
  }),
  requestContext: { set: () => {} },
  auth: {
    verify: async () => session,
  },
  organizations: {
    getByExternalId: async () => ORG,
    getOrgUser: async () => ORG_USER,
    actorFor: async () => ACTOR,
    ...resolvesTo(() => resolvedCaller(ORG, USER, ORG_USER, ACTOR)),
  },
  identity: {
    getUserByExternalId: async () => USER,
  },
  queries: { chats: guardQueries(port, chatsQueryAccess) },
  subscriptions: { setChat: record('setChat', undefined) },
  chats: {
    startDirect: record('startDirect', ROW),
    startGroup: record('startGroup', ROW),
    addParticipant: record('addParticipant', ROW),
    leave: record('leave', ROW),
    accept: record('accept', ROW),
    decline: record('decline', ROW),
    lock: record('lock', ROW),
    unlock: record('unlock', ROW),
    typing: record('typing', undefined),
    markRead: record('markRead', undefined),
    block: record('block', undefined),
    unblock: record('unblock', undefined),
    editMessage: record('editMessage', { id: 'msg_1' }),
    deleteMessage: record('deleteMessage', { id: 'msg_1' }),
    setReaction: record('setReaction', { reactions: { '👍': 1 }, viewerReaction: '👍' }),
    flagMessage: record('flagMessage', {
      orgId: ORG.id,
      id: 'mfl_1',
      communityId: 'cmy_1',
      messageId: 'msg_1',
      orgUserId: 'ou_sarah',
      reason: 'spam',
      resolvedAt: null,
      resolution: null,
      resolvedBy: null,
      createdAt: AT,
      updatedAt: AT,
    }),
    resolveMessageFlags: record('resolveMessageFlags', undefined),
    send: async (...args: unknown[]) => {
      calls.push({ method: 'send', args });
      if (args[0] === 'cht_locked') {
        throw new ForbiddenError('This chat is locked');
      }
      return { id: 'msg_1' };
    },
    watch: async (...args: unknown[]) => {
      calls.push({ method: 'watch', args });
      if (!watched) {
        throw new UnavailableError('Live chat is not available');
      }
      return watched();
    },
  },
} as unknown as Container;

let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  app.addHook('onRequest', async (_req, reply) => {
    reply.header('access-control-allow-origin', 'https://community.example.com');
  });
  registerAuth(app, container);
  await chatRoutes(app, container);
  await communitiesRoutes(app, container);
  await communityModerationRoutes(app, container);
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  calls.length = 0;
  session = { user: { id: USER.id }, session: { activeOrganizationId: ORG.id } };
  watched = null;
});

function last(method: string) {
  return calls.filter((call) => call.method === method).at(-1)?.args;
}

const named = () => calls.map((call) => call.method);

describe('chat routes', () => {
  it('lists the chats of a community through the query, with the filters and the totals', async () => {
    for (const [query, expected] of [
      ['?requests=true', { page: 1, pageSize: 20, requests: true }],
      ['?requests=false&page=2&pageSize=5', { page: 2, pageSize: 5, requests: false }],
      ['?with=ou_james', { page: 1, pageSize: 20, with: 'ou_james' }],
      ['', { page: 1, pageSize: 20 }],
    ] as const) {
      const res = await app.inject({ method: 'GET', url: `/api/communities/cmy_1/chats${query}` });
      expect(res.statusCode).toBe(200);
      expect(last('listChats')).toEqual(['cmy_1', expected, SCOPE]);
    }
    const list = await app.inject({ method: 'GET', url: '/api/communities/cmy_1/chats' });
    expect(list.json()).toEqual({
      rows: [SHOWN_CHAT],
      total: 1,
      page: 1,
      pageSize: 20,
      unread: 3,
      requests: 1,
    });
    expect(named()).toEqual(Array(5).fill('listChats'));
    for (const bad of ['?requests=maybe', '?pageSize=500', '?sort=name']) {
      const res = await app.inject({ method: 'GET', url: `/api/communities/cmy_1/chats${bad}` });
      expect(res.statusCode).toBe(400);
    }
    const hidden = await app.inject({ method: 'GET', url: '/api/communities/missing/chats' });
    expect(hidden.statusCode).toBe(404);
  });

  it('reads one chat and the messages of a chat through the queries', async () => {
    const chat = await app.inject({ method: 'GET', url: '/api/chats/cht_1' });
    expect(chat.statusCode).toBe(200);
    expect(chat.json()).toEqual(SHOWN_CHAT);
    expect(last('getChat')).toEqual(['cht_1', SCOPE]);
    expect((await app.inject({ method: 'GET', url: '/api/chats/missing' })).statusCode).toBe(404);

    const messages = await app.inject({
      method: 'GET',
      url: '/api/chats/cht_1/messages?page=3&pageSize=10',
    });
    expect(messages.statusCode).toBe(200);
    expect(messages.json()).toEqual({ rows: [SHOWN_MESSAGE], total: 1, page: 1, pageSize: 20 });
    expect(last('listMessages')).toEqual(['cht_1', { page: 3, pageSize: 10 }, SCOPE]);
    expect(
      (await app.inject({ method: 'GET', url: '/api/chats/missing/messages' })).statusCode,
    ).toBe(404);
    expect(
      (await app.inject({ method: 'GET', url: '/api/chats/cht_1/messages?page=0' })).statusCode,
    ).toBe(400);
  });

  it('starts a chat in the community of the path and returns it as the query reads it', async () => {
    const direct = await app.inject({
      method: 'POST',
      url: '/api/communities/cmy_1/chats/direct',
      payload: { orgUserId: 'ou_james', body: 'Hola' },
    });
    expect(direct.statusCode).toBe(200);
    expect(direct.json()).toEqual(SHOWN_CHAT);
    expect(last('startDirect')).toEqual([
      { communityId: 'cmy_1', orgUserId: 'ou_james', body: 'Hola', assetIds: [] },
      ACTOR,
    ]);
    expect(last('getChat')).toEqual(['cht_1', SCOPE]);

    const group = await app.inject({
      method: 'POST',
      url: '/api/communities/cmy_1/chats/group',
      payload: { orgUserIds: ['ou_james', 'ou_emma'] },
    });
    expect(group.statusCode).toBe(201);
    expect(group.json()).toEqual(SHOWN_CHAT);
    expect(last('startGroup')).toEqual([
      { communityId: 'cmy_1', orgUserIds: ['ou_james', 'ou_emma'] },
      ACTOR,
    ]);
    expect(named()).toEqual(['startDirect', 'getChat', 'startGroup', 'getChat']);

    for (const payload of [
      { communityId: 'cmy_2', orgUserId: 'ou_james', body: 'Hola' },
      { orgUserId: 'ou_james' },
    ]) {
      const bad = await app.inject({
        method: 'POST',
        url: '/api/communities/cmy_1/chats/direct',
        payload,
      });
      expect(bad.statusCode).toBe(400);
    }
  });

  it('adds a participant, accepts and declines a request, then reads the chat', async () => {
    const added = await app.inject({
      method: 'POST',
      url: '/api/chats/cht_1/participants',
      payload: { orgUserId: 'ou_emma' },
    });
    expect(added.statusCode).toBe(200);
    expect(added.json()).toEqual(SHOWN_CHAT);
    expect(last('addParticipant')).toEqual(['cht_1', 'ou_emma', ACTOR]);

    const accepted = await app.inject({ method: 'POST', url: '/api/chats/cht_1/accept' });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json()).toEqual(SHOWN_CHAT);
    expect(last('accept')).toEqual(['cht_1', ACTOR]);

    const declined = await app.inject({ method: 'POST', url: '/api/chats/cht_1/decline' });
    expect(declined.statusCode).toBe(200);
    expect(declined.json()).toEqual(SHOWN_CHAT);
    expect(last('decline')).toEqual(['cht_1', ACTOR]);
    expect(named()).toEqual([
      'addParticipant',
      'getChat',
      'accept',
      'getChat',
      'decline',
      'getChat',
    ]);
  });

  it('answers 204 to the commands that return nothing, by the id of the chat', async () => {
    for (const [action, expected] of [
      ['leave', ['cht_1', ACTOR]],
      ['lock', ['cht_1', ACTOR]],
      ['unlock', ['cht_1', ACTOR]],
      ['typing', ['cht_1', ACTOR]],
    ] as const) {
      const res = await app.inject({ method: 'POST', url: `/api/chats/cht_1/${action}` });
      expect(res.statusCode).toBe(204);
      expect(res.body).toBe('');
      expect(last(action)).toEqual(expected);
    }
    const read = await app.inject({
      method: 'POST',
      url: '/api/chats/cht_1/read',
      payload: { messageId: 'msg_1' },
    });
    expect(read.statusCode).toBe(204);
    expect(last('markRead')).toEqual(['cht_1', 'msg_1', ACTOR]);
    const muted = await app.inject({
      method: 'PUT',
      url: '/api/chats/cht_1/subscription',
      payload: { state: 'muted' },
    });
    expect(muted.statusCode).toBe(204);
    expect(last('setChat')).toEqual(['cht_1', { state: 'muted' }, ACTOR]);
    expect(named()).not.toContain('getChat');
  });

  it('sends, edits and deletes a message and returns it as the query reads it', async () => {
    const clientId = '0f6c2a8e-3b1d-4c8e-9a51-6d2f0b7e4c13';
    const sent = await app.inject({
      method: 'POST',
      url: '/api/chats/cht_1/messages',
      payload: { body: 'Hola', clientId },
    });
    expect(sent.statusCode).toBe(201);
    expect(sent.json()).toEqual(SHOWN_MESSAGE);
    expect(last('send')).toEqual([
      'cht_1',
      { body: 'Hola', replyToId: null, assetIds: [], clientId },
      ACTOR,
    ]);
    expect(last('getMessage')).toEqual(['msg_1', SCOPE]);

    const edited = await app.inject({
      method: 'PATCH',
      url: '/api/messages/msg_1',
      payload: { body: 'Hola a todos' },
    });
    expect(edited.statusCode).toBe(200);
    expect(edited.json()).toEqual(SHOWN_MESSAGE);
    expect(last('editMessage')).toEqual(['msg_1', 'Hola a todos', ACTOR]);

    const deleted = await app.inject({ method: 'DELETE', url: '/api/messages/msg_1' });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual(SHOWN_MESSAGE);
    expect(last('deleteMessage')).toEqual(['msg_1', ACTOR]);
    expect(named()).toEqual([
      'send',
      'getMessage',
      'editMessage',
      'getMessage',
      'deleteMessage',
      'getMessage',
    ]);

    calls.length = 0;
    const bad = await app.inject({
      method: 'POST',
      url: '/api/chats/cht_1/messages',
      payload: { body: 'Hola', clientId: 'not-a-uuid' },
    });
    expect(bad.statusCode).toBe(400);
    const refused = await app.inject({
      method: 'POST',
      url: '/api/chats/cht_locked/messages',
      payload: { body: 'Hola' },
    });
    expect(refused.statusCode).toBe(403);
    expect(named()).toEqual(['send']);
  });

  it('passes a message of only attachments to the service with an empty body', async () => {
    const sent = await app.inject({
      method: 'POST',
      url: '/api/chats/cht_1/messages',
      payload: { body: '  ', assetIds: ['ast_1'] },
    });
    expect(sent.statusCode).toBe(201);
    expect(last('send')).toEqual([
      'cht_1',
      { body: '', replyToId: null, assetIds: ['ast_1'] },
      ACTOR,
    ]);
    const cleared = await app.inject({
      method: 'PATCH',
      url: '/api/messages/msg_1',
      payload: { body: '' },
    });
    expect(cleared.statusCode).toBe(200);
    expect(last('editMessage')).toEqual(['msg_1', '', ACTOR]);
    const direct = await app.inject({
      method: 'POST',
      url: '/api/communities/cmy_1/chats/direct',
      payload: { orgUserId: 'ou_james', body: null, assetIds: ['ast_1'] },
    });
    expect(direct.statusCode).toBe(200);
    expect(last('startDirect')).toEqual([
      { communityId: 'cmy_1', orgUserId: 'ou_james', body: null, assetIds: ['ast_1'] },
      ACTOR,
    ]);
  });

  it('reacts to, flags and dismisses the flags of a message by its id', async () => {
    const set = await app.inject({
      method: 'PUT',
      url: '/api/messages/msg_1/reaction',
      payload: { emoji: '👍' },
    });
    expect(set.statusCode).toBe(200);
    expect(set.json()).toEqual(SHOWN_MESSAGE);
    expect(last('setReaction')).toEqual(['msg_1', '👍', ACTOR]);
    expect(last('getMessage')).toEqual(['msg_1', SCOPE]);
    const cleared = await app.inject({ method: 'DELETE', url: '/api/messages/msg_1/reaction' });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json()).toEqual(SHOWN_MESSAGE);
    expect(last('setReaction')).toEqual(['msg_1', null, ACTOR]);

    const flagged = await app.inject({
      method: 'POST',
      url: '/api/messages/msg_1/flags',
      payload: { reason: 'spam' },
    });
    expect(flagged.statusCode).toBe(200);
    expect(flagged.json()).toEqual(SHOWN_MESSAGE);
    expect(last('flagMessage')).toEqual(['msg_1', 'spam', ACTOR]);
    expect(last('getMessage')).toEqual(['msg_1', SCOPE]);

    const resolved = await app.inject({
      method: 'POST',
      url: '/api/messages/msg_1/flags/resolve',
      payload: { resolution: 'dismissed' },
    });
    expect(resolved.statusCode).toBe(200);
    expect(resolved.json()).toEqual(SHOWN_MESSAGE);
    expect(last('resolveMessageFlags')).toEqual(['msg_1', 'dismissed', ACTOR]);
    const other = await app.inject({
      method: 'POST',
      url: '/api/messages/msg_1/flags/resolve',
      payload: { resolution: 'deleted' },
    });
    expect(other.statusCode).toBe(400);
  });

  it('lists the blocks the caller made in a community through the query, with the page', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/communities/cmy_1/blocks?page=2&pageSize=5',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      rows: [
        {
          person: { ...SARAH, id: 'ou_james', team: false, roleName: null },
          createdAt: at,
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    });
    expect(last('listBlocks')).toEqual(['cmy_1', { page: 2, pageSize: 5 }, SCOPE]);
    expect(
      (await app.inject({ method: 'GET', url: '/api/communities/missing/blocks' })).statusCode,
    ).toBe(404);
    expect(
      (await app.inject({ method: 'GET', url: '/api/communities/cmy_1/blocks?sort=name' }))
        .statusCode,
    ).toBe(400);
  });

  it('blocks and unblocks a person in a community', async () => {
    const url = '/api/communities/cmy_1/blocks/ou_james';
    expect((await app.inject({ method: 'PUT', url })).statusCode).toBe(204);
    expect(last('block')).toEqual(['cmy_1', 'ou_james', ACTOR]);
    expect((await app.inject({ method: 'DELETE', url })).statusCode).toBe(204);
    expect(last('unblock')).toEqual(['cmy_1', 'ou_james', ACTOR]);
  });

  it('no longer serves the member prefix, the community-scoped item commands or the merged reads', async () => {
    for (const [method, url] of [
      ['GET', '/api/member/communities/cmy_1/chats'],
      ['GET', '/api/member/communities/cmy_1/chats/events'],
      ['GET', '/api/member/communities/cmy_1/chats/unread'],
      ['GET', '/api/member/communities/cmy_1/chats/direct/ou_james'],
      ['GET', '/api/communities/cmy_1/chats/unread'],
      ['GET', '/api/communities/cmy_1/chats/direct/ou_james'],
      ['GET', '/api/communities/cmy_1/message-queue'],
      ['GET', '/api/member/chats/cht_1'],
      ['GET', '/api/member/chats/cht_1/messages'],
      ['POST', '/api/member/chats/direct'],
      ['POST', '/api/member/chats/group'],
      ['POST', '/api/member/chats/cht_1/messages'],
      ['POST', '/api/member/chats/cht_1/typing'],
      ['POST', '/api/member/chats/cht_1/leave'],
      ['PATCH', '/api/member/messages/msg_1'],
      ['DELETE', '/api/member/messages/msg_1'],
      ['PUT', '/api/member/messages/msg_1/reaction'],
      ['POST', '/api/member/messages/msg_1/flags'],
      ['PUT', '/api/member/communities/cmy_1/blocks/ou_james'],
      ['POST', '/api/communities/cmy_1/chats/cht_1/lock'],
      ['POST', '/api/communities/cmy_1/chats/cht_1/unlock'],
      ['POST', '/api/communities/cmy_1/messages/msg_1/flags/resolve'],
    ] as const) {
      const res = await app.inject({ method, url, payload: method === 'GET' ? undefined : {} });
      expect([url, res.statusCode]).toEqual([url, 404]);
    }
    expect(calls).toEqual([]);
  });

  it('answers 401 without a session and 503 without live delivery on the stream', async () => {
    const url = '/api/communities/cmy_1/chats/events';
    session = null;
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
    expect(last('watch')).toBeUndefined();
    session = { user: { id: USER.id }, session: { activeOrganizationId: ORG.id } };
    const res = await app.inject({ method: 'GET', url });
    expect(res.statusCode).toBe(503);
    expect(res.headers['content-type']).toContain('application/json');
    expect(last('watch')).toEqual(['cmy_1', ACTOR]);
  });

  it('answers 403 on the stream when the service refuses', async () => {
    watched = async () => {
      throw new ForbiddenError('You are not a member of this community');
    };
    const res = await app.inject({ method: 'GET', url: '/api/communities/cmy_1/chats/events' });
    expect(res.statusCode).toBe(403);
  });

  it('streams each event as a frame whose data carries its type', async () => {
    watched = async () =>
      events([
        { type: 'ready', heartbeatMs: 25000 },
        { type: 'unread', unread: 3, requests: 1 },
        { type: 'chat.updated', chatId: 'cht_1', chat: CHAT },
        { type: 'message.created', chatId: 'cht_1', message: MESSAGE },
        {
          type: 'typing',
          chatId: 'cht_1',
          orgUserId: 'ou_james',
          until: new Date('2026-11-05T09:00:05.000Z'),
        },
        { type: 'closed', reason: 'shutdown' },
      ]);
    const res = await app.inject({
      method: 'GET',
      url: '/api/communities/cmy_1/chats/events',
      headers: { 'x-request-id': 'req-1' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/event-stream; charset=utf-8');
    expect(res.headers['cache-control']).toBe('no-cache, no-transform');
    expect(res.headers['x-accel-buffering']).toBe('no');
    expect(res.headers['access-control-allow-origin']).toBe('https://community.example.com');
    expect(res.body).toBe(
      [
        'event: ready\ndata: {"type":"ready","heartbeatMs":25000}\n\n',
        'event: unread\ndata: {"type":"unread","unread":3,"requests":1}\n\n',
        `event: chat.updated\ndata: ${JSON.stringify({ type: 'chat.updated', chatId: 'cht_1', chat: SHOWN_CHAT })}\n\n`,
        `event: message.created\ndata: ${JSON.stringify({ type: 'message.created', chatId: 'cht_1', message: SHOWN_MESSAGE })}\n\n`,
        'event: typing\ndata: {"type":"typing","chatId":"cht_1","orgUserId":"ou_james","until":"2026-11-05T09:00:05.000Z"}\n\n',
        'event: closed\ndata: {"type":"closed","reason":"shutdown"}\n\n',
      ].join(''),
    );
  });
});
