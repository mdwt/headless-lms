import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { CHAT_CHANNEL, type ChatLiveEvent } from '@headless-lms/core/discussion';
import type { JsonValue, PubSub } from '@headless-lms/core/shared/ports';
import { buildServer } from '../http/server.js';
import type { ServerConfig } from '../http/config.js';
import { ChatDetail, ChatsPage, MessageDetail, MessagesPage } from '../http/schemas/index.js';
import { buildContainer, type Config, type Container } from './container.js';

const url = process.env.TEST_DATABASE_URL;

const tag = Math.random().toString(36).slice(2, 10);
const API = 'https://api.platform.test';
const ADMIN = 'https://admin.platform.test';

type Jar = Map<string, string>;
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

describe.skipIf(!url)('chats and messages, end to end on Postgres', () => {
  let app: FastifyInstance;
  let container: Container;
  const subscribers = new Set<(message: JsonValue) => void>();
  const pubsub: PubSub = {
    async publish(_channel, message) {
      for (const handler of subscribers) {
        handler(message);
      }
    },
    subscribe(_channel, handler) {
      subscribers.add(handler);
      return () => subscribers.delete(handler);
    },
    async start() {},
    async stop() {},
  };
  const sarah: Jar = new Map();
  const james: Jar = new Map();
  const emma: Jar = new Map();
  const inviteUrls = new Map<string, string>();
  const emails = {
    sarah: `sarah-${tag}@example.com`,
    james: `james-${tag}@example.com`,
    emma: `emma-${tag}@example.com`,
  };
  const ids = { org: '', james: '', emma: '', community: '', chat: '', hola: '', gracias: '' };

  async function call(jar: Jar, method: Method, path: string, body?: unknown) {
    const res = await app.inject({
      method,
      url: path,
      headers: {
        origin: ADMIN,
        ...(jar.size > 0 && {
          cookie: [...jar].map(([key, value]) => `${key}=${value}`).join('; '),
        }),
      },
      ...(body !== undefined && { payload: body as object }),
    });
    const setCookies = res.headers['set-cookie'];
    for (const line of setCookies ? [setCookies].flat() : []) {
      const [pair, ...attributes] = line.split(';');
      const [key, ...value] = pair!.split('=');
      if (attributes.some((attribute) => /max-age=0/i.test(attribute))) {
        jar.delete(key!.trim());
      } else {
        jar.set(key!.trim(), value.join('='));
      }
    }
    return res;
  }

  async function signUp(jar: Jar, email: string, name: string) {
    const res = await call(jar, 'POST', '/api/auth/sign-up/email', {
      email,
      password: 'correct horse battery',
      name,
    });
    expect(res.statusCode).toBe(200);
  }

  async function join(jar: Jar, email: string, name: string, roleKey: string): Promise<string> {
    const invited = await call(sarah, 'POST', '/api/organizations/invites', { email, roleKey });
    expect(invited.statusCode).toBe(201);
    const token = new URL(inviteUrls.get(email)!).searchParams.get('token');
    await signUp(jar, email, name);
    const accepted = await call(jar, 'POST', '/api/organizations/invites/accept', { token });
    expect(accepted.statusCode).toBe(200);
    await call(jar, 'GET', '/api/auth/get-session?disableCookieCache=true');
    const orgUserId = (invited.json() as { orgUserId: string }).orgUserId;
    const granted = await call(sarah, 'POST', '/api/entitlements', {
      orgUserId,
      contentId: ids.community,
      expiresAt: null,
    });
    expect(granted.statusCode).toBe(201);
    return orgUserId;
  }

  const chatsOf = async (jar: Jar, query = '') => {
    const res = await call(jar, 'GET', `/api/communities/${ids.community}/chats${query}`);
    expect(res.statusCode).toBe(200);
    return ChatsPage.parse(res.json());
  };

  const messagesOf = async (jar: Jar) => {
    const res = await call(jar, 'GET', `/api/chats/${ids.chat}/messages`);
    expect(res.statusCode).toBe(200);
    return MessagesPage.parse(res.json());
  };

  beforeAll(async () => {
    const config: Config = {
      databaseUrl: url!,
      authBaseURL: API,
      authSecret: 'a'.repeat(32),
      trustedOrigins: [ADMIN, API],
      credentialStoreKey: Buffer.alloc(32, 1).toString('base64'),
      cookieDomain: '.platform.test',
      adminAppUrl: ADMIN,
      deliveryExpirySeconds: 3600,
      memberImageMaxBytes: 1_000_000,
      memberFileMaxBytes: 1_000_000,
      logging: { level: 'error' },
      outbox: { enabled: false },
    };
    container = await buildContainer(config, {
      adapters: {
        pubsub,
        email: { send: async () => {} },
        templates: {
          render: async (id, _ctx, params) => {
            if ('inviteUrl' in params && typeof params.inviteUrl === 'string') {
              const link = new URL(params.inviteUrl);
              inviteUrls.set(link.searchParams.get('email') ?? '', params.inviteUrl);
            }
            return { subject: id, html: id, text: id };
          },
        },
      },
    });
    const server: ServerConfig = {
      port: 0,
      host: '127.0.0.1',
      publicUrl: API,
      clientOrigins: [ADMIN],
      requestLogging: false,
      deliveryExpirySeconds: 3600,
      memberImageMaxBytes: 1_000_000,
      memberFileMaxBytes: 1_000_000,
      pubsubDatabaseUrl: url!,
      container: config,
    };
    app = await buildServer(server, container);
    await app.ready();
    await container.chatHub?.start();

    await signUp(sarah, emails.sarah, 'Sarah Lee');
    const acme = await call(sarah, 'POST', '/api/organizations', {
      name: 'Spanish in 90 Days',
      slug: `spanish-${tag}`,
    });
    expect(acme.statusCode).toBe(201);
    ids.org = (acme.json() as { id: string }).id;
    await call(sarah, 'GET', '/api/auth/get-session?disableCookieCache=true');
    const community = await call(sarah, 'POST', '/api/communities', { title: 'Spring cohort' });
    expect(community.statusCode).toBe(201);
    ids.community = (community.json() as { id: string }).id;
    const published = await call(sarah, 'PATCH', `/api/communities/${ids.community}`, {
      status: 'published',
    });
    expect(published.statusCode).toBe(200);
    ids.james = await join(james, emails.james, 'James Park', 'moderator');
    ids.emma = await join(emma, emails.emma, 'Emma Stone', 'instructor');
  });

  afterAll(async () => {
    await app?.close();
  });

  it('starts a direct chat and returns it in the shape the reads return', async () => {
    const started = await call(emma, 'POST', `/api/communities/${ids.community}/chats/direct`, {
      orgUserId: ids.james,
      body: 'Hola James',
    });

    expect(started.statusCode).toBe(200);
    const chat = ChatDetail.parse(started.json());
    ids.chat = chat.id;
    expect(chat).toMatchObject({
      communityId: ids.community,
      kind: 'direct',
      status: 'open',
      createdBy: ids.emma,
      request: false,
      unread: 0,
      subscription: null,
      lastMessage: { orgUserId: ids.emma, body: 'Hola James', deletedAt: null },
    });
    expect(chat.participants.map((person) => [person.id, person.team, person.roleName])).toEqual(
      [
        [ids.james, true, 'Moderator'],
        [ids.emma, true, 'Instructor'],
      ].sort(([a], [b]) => String(a).localeCompare(String(b))),
    );
    expect(chat.participants.find((person) => person.id === ids.emma)).toMatchObject({
      firstName: 'Emma',
      lastName: 'Stone',
      displayName: 'Emma Stone',
    });

    const read = await call(emma, 'GET', `/api/chats/${ids.chat}`);
    expect(read.statusCode).toBe(200);
    expect(read.json()).toEqual(started.json());
    const again = await call(emma, 'POST', `/api/communities/${ids.community}/chats/direct`, {
      orgUserId: ids.james,
      body: null,
    });
    expect(again.json()).toEqual(started.json());
  });

  it('lists the chat to each participant with their own unread count and totals', async () => {
    const mine = await chatsOf(james);

    expect(mine).toMatchObject({ total: 1, page: 1, pageSize: 20, unread: 1, requests: 0 });
    expect(mine.rows[0]).toMatchObject({ id: ids.chat, unread: 1, lastReadMessageId: null });
    expect(await chatsOf(emma)).toMatchObject({ total: 1, unread: 0, rows: [{ unread: 0 }] });
    expect((await chatsOf(james, `?with=${ids.emma}`)).rows.map((row) => row.id)).toEqual([
      ids.chat,
    ]);
    expect((await chatsOf(james, `?with=${ids.james}`)).rows).toEqual([]);
    expect((await chatsOf(james, '?requests=true')).rows).toEqual([]);
    expect(await chatsOf(sarah)).toMatchObject({ rows: [], total: 0, unread: 0, requests: 0 });
  });

  it('sends a message and returns it in the shape of a row of the message list', async () => {
    const sent = await call(james, 'POST', `/api/chats/${ids.chat}/messages`, {
      body: `Gracias <@${ids.emma}>`,
    });

    expect(sent.statusCode).toBe(201);
    const message = MessageDetail.parse(sent.json());
    ids.gracias = message.id;
    expect(message).toMatchObject({
      chatId: ids.chat,
      communityId: ids.community,
      orgUserId: ids.james,
      sender: { id: ids.james, displayName: 'James Park', team: true, roleName: 'Moderator' },
      attachments: [],
      reactions: {},
      viewerReaction: null,
      mentions: [{ orgUserId: ids.emma, name: 'Emma Stone' }],
    });

    const page = await messagesOf(james);
    expect(page).toMatchObject({ total: 2, page: 1, pageSize: 20 });
    expect(page.rows.map((row) => row.body)).toEqual([`Gracias <@${ids.emma}>`, 'Hola James']);
    expect(page.rows[0]).toEqual(message);
    ids.hola = page.rows[1]!.id;
  });

  it('moves the read mark, the reaction and the mute into what the reads return', async () => {
    const read = await call(james, 'POST', `/api/chats/${ids.chat}/read`, {
      messageId: ids.hola,
    });
    expect(read.statusCode).toBe(204);
    const reacted = await call(james, 'PUT', `/api/messages/${ids.hola}/reaction`, {
      emoji: '👍',
    });
    expect(reacted.json()).toMatchObject({
      id: ids.hola,
      reactions: { '👍': 1 },
      viewerReaction: '👍',
    });
    const muted = await call(emma, 'PUT', `/api/chats/${ids.chat}/subscription`, {
      state: 'muted',
    });
    expect(muted.statusCode).toBe(204);

    expect(await chatsOf(james)).toMatchObject({
      unread: 0,
      rows: [{ unread: 0, lastReadMessageId: ids.hola, subscription: null }],
    });
    expect(await chatsOf(emma)).toMatchObject({
      unread: 0,
      rows: [{ unread: 1, subscription: { state: 'muted', mutedUntil: null } }],
    });
    const hola = (rows: { id: string }[]) => rows.find((row) => row.id === ids.hola);
    expect(hola((await messagesOf(james)).rows)).toMatchObject({
      reactions: { '👍': 1 },
      viewerReaction: '👍',
    });
    expect(hola((await messagesOf(emma)).rows)).toMatchObject({
      reactions: { '👍': 1 },
      viewerReaction: null,
    });
  });

  it('answers a delete with the message as the caller reads it, body and all for a moderator', async () => {
    const edited = await call(emma, 'PATCH', `/api/messages/${ids.hola}`, { body: 'Hola, James' });
    expect(edited.statusCode).toBe(200);
    expect(MessageDetail.parse(edited.json())).toMatchObject({ body: 'Hola, James' });
    expect(MessageDetail.parse(edited.json()).editedAt).toBeInstanceOf(Date);

    const deleted = await call(emma, 'DELETE', `/api/messages/${ids.hola}`);
    expect(deleted.statusCode).toBe(200);
    expect(MessageDetail.parse(deleted.json())).toMatchObject({ id: ids.hola, body: '' });
    expect(MessageDetail.parse(deleted.json()).deletedAt).toBeInstanceOf(Date);

    const forEmma = (await messagesOf(emma)).rows.find((row) => row.id === ids.hola);
    const forJames = (await messagesOf(james)).rows.find((row) => row.id === ids.hola);
    expect(forEmma?.body).toBe('');
    expect(forJames?.body).toBe('Hola, James');

    const byModerator = await call(sarah, 'DELETE', `/api/messages/${ids.gracias}`);
    expect(byModerator.statusCode).toBe(200);
    expect(MessageDetail.parse(byModerator.json())).toMatchObject({
      id: ids.gracias,
      body: `Gracias <@${ids.emma}>`,
      mentions: [],
    });
  });

  it('keeps a chat from a moderator who is not in it, who can still lock it', async () => {
    expect((await call(sarah, 'GET', `/api/chats/${ids.chat}`)).statusCode).toBe(404);
    expect((await call(sarah, 'GET', `/api/chats/${ids.chat}/messages`)).statusCode).toBe(404);
    expect((await call(emma, 'POST', `/api/chats/${ids.chat}/lock`)).statusCode).toBe(403);

    const locked = await call(sarah, 'POST', `/api/chats/${ids.chat}/lock`);
    expect(locked.statusCode).toBe(204);
    expect(locked.body).toBe('');
    const chat = ChatDetail.parse((await call(james, 'GET', `/api/chats/${ids.chat}`)).json());
    expect(chat.lockedAt).toBeInstanceOf(Date);
    const refused = await call(emma, 'POST', `/api/chats/${ids.chat}/messages`, { body: 'Hola' });
    expect(refused.statusCode).toBe(403);
    expect((await call(sarah, 'POST', `/api/chats/${ids.chat}/unlock`)).statusCode).toBe(204);
    expect(
      ChatDetail.parse((await call(james, 'GET', `/api/chats/${ids.chat}`)).json()).lockedAt,
    ).toBeNull();
  });

  it('starts a group chat, and takes it from a person who leaves', async () => {
    const started = await call(sarah, 'POST', `/api/communities/${ids.community}/chats/group`, {
      orgUserIds: [ids.james, ids.emma],
    });
    expect(started.statusCode).toBe(201);
    const group = ChatDetail.parse(started.json());
    expect(group).toMatchObject({ kind: 'group', status: 'open', lastMessage: null });
    expect(group.participants).toHaveLength(3);
    expect(group.participants.find((person) => person.firstName === 'Sarah')).toMatchObject({
      team: true,
      roleName: 'Owner',
    });
    expect((await chatsOf(james)).rows.map((row) => row.id)).toEqual([group.id, ids.chat]);

    const left = await call(emma, 'POST', `/api/chats/${group.id}/leave`);
    expect(left.statusCode).toBe(204);
    expect((await call(emma, 'GET', `/api/chats/${group.id}`)).statusCode).toBe(404);
    expect((await chatsOf(emma)).rows.map((row) => row.id)).toEqual([ids.chat]);
    const rest = ChatDetail.parse((await call(james, 'GET', `/api/chats/${group.id}`)).json());
    expect(rest.participants).toHaveLength(2);

    const back = await call(james, 'POST', `/api/chats/${group.id}/participants`, {
      orgUserId: ids.emma,
    });
    expect(back.statusCode).toBe(200);
    expect(ChatDetail.parse(back.json()).participants).toHaveLength(3);
  });

  it('pushes a viewer the message and the chat of a live event as the reads return them', async () => {
    const actor = await container.organizations.actorFor(ids.org, ids.james);
    const stream = (await container.chats.watch(ids.community, actor!))[Symbol.asyncIterator]();
    const seen: ChatLiveEvent[] = [];
    const next = async (type: ChatLiveEvent['type']) => {
      for (;;) {
        const found = seen.find((event) => event.type === type);
        if (found) {
          return found;
        }
        seen.push((await stream.next()).value as ChatLiveEvent);
      }
    };
    expect(await next('ready')).toEqual({ type: 'ready', heartbeatMs: 25_000 });

    const sent = await call(emma, 'POST', `/api/chats/${ids.chat}/messages`, { body: 'En vivo' });
    expect(sent.statusCode).toBe(201);
    const change = { orgId: ids.org, communityId: ids.community, chatId: ids.chat };
    await pubsub.publish(CHAT_CHANNEL, {
      ...change,
      event: 'discussion.message.sent',
      messageId: (sent.json() as { id: string }).id,
    });
    const created = await next('message.created');
    await pubsub.publish(CHAT_CHANNEL, {
      ...change,
      event: 'discussion.chat.updated',
      members: [ids.james, ids.emma],
    });
    const updated = await next('chat.updated');
    await stream.return?.();

    const [newest] = (await messagesOf(james)).rows;
    expect(created).toEqual({ type: 'message.created', chatId: ids.chat, message: newest });
    expect(newest).toMatchObject({ body: 'En vivo', orgUserId: ids.emma, viewerReaction: null });
    const chat = ChatDetail.parse((await call(james, 'GET', `/api/chats/${ids.chat}`)).json());
    expect(updated).toEqual({ type: 'chat.updated', chatId: ids.chat, chat });
    expect(chat).toMatchObject({ unread: 1, lastMessage: { body: 'En vivo' } });
  });

  it('answers 404 to the reads of a community the caller is not a member of, and on the old URLs', async () => {
    const other = await call(sarah, 'POST', '/api/communities', { title: 'Autumn cohort' });
    const elsewhere = (other.json() as { id: string }).id;
    expect((await call(sarah, 'GET', `/api/communities/${elsewhere}/chats`)).statusCode).toBe(200);
    expect((await call(james, 'GET', `/api/communities/${elsewhere}/chats`)).statusCode).toBe(404);
    expect((await call(james, 'GET', '/api/communities/cmy_missing/chats')).statusCode).toBe(404);
    for (const path of [
      `/api/member/communities/${ids.community}/chats`,
      `/api/member/chats/${ids.chat}`,
      `/api/communities/${ids.community}/chats/unread`,
      `/api/communities/${ids.community}/message-queue`,
    ]) {
      expect((await call(james, 'GET', path)).statusCode).toBe(404);
    }
  });
});
