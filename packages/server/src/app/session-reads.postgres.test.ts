import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createDb } from '@headless-lms/adapter-db';
import { buildServer } from '../http/server.js';
import { buildContainer, type Config, type Container } from './container.js';

const url = process.env.TEST_DATABASE_URL;

const tag = Math.random().toString(36).slice(2, 10);
const API = 'https://api.platform.test';
const ADMIN = 'https://admin.platform.test';
const LEARN = `https://learn-${tag}.test`;
const GLOBEX = `https://globex-${tag}.test`;
const STRANGER = `https://stranger-${tag}.test`;
const ANOTHER = 'This session is for another organization';

describe.skipIf(!url)('the reads of the session check, on Postgres', () => {
  let container: Container;
  let app: FastifyInstance;
  const invites = new Map<string, string>();
  const statements: string[] = [];
  const people = { sarah: '', james: '' };
  let acmeId = '';
  let jamesId = '';
  let apiKey = '';

  async function call(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    options: { cookie?: string; origin?: string; body?: object; key?: string } = {},
  ) {
    return app.inject({
      method,
      url: path,
      headers: {
        ...(options.origin && { origin: options.origin }),
        ...(options.cookie && { cookie: options.cookie }),
        ...(options.key && { 'x-api-key': options.key }),
      },
      ...(options.body && { payload: options.body }),
    });
  }

  const cookiesOf = (res: Awaited<ReturnType<typeof call>>): string =>
    [res.headers['set-cookie'] ?? []]
      .flat()
      .map((line) => line.split(';')[0])
      .join('; ');

  async function sign(path: 'sign-up' | 'sign-in', name: string, origin: string): Promise<string> {
    const res = await call('POST', `/api/auth/${path}/email`, {
      origin,
      body: {
        email: `${name.toLowerCase()}-${tag}@example.com`,
        password: 'correct horse battery',
        ...(path === 'sign-up' && { name: `${name} Lee` }),
      },
    });
    expect(res.statusCode).toBe(200);
    return cookiesOf(res);
  }

  async function organization(cookie: string, name: string, domain: string): Promise<string> {
    const created = await call('POST', '/api/organizations', {
      cookie,
      origin: ADMIN,
      body: { name, slug: `${name.toLowerCase()}-${tag}` },
    });
    expect(created.statusCode).toBe(201);
    const served = await call('POST', '/api/apps', {
      cookie,
      origin: ADMIN,
      body: { name, slug: 'learn', domain, courses: true, community: true },
    });
    expect(served.statusCode).toBe(201);
    return (created.json() as { id: string }).id;
  }

  async function reads(...args: Parameters<typeof call>) {
    statements.length = 0;
    const res = await call(...args);
    return { status: res.statusCode, body: res.json(), statements: [...statements] };
  }

  beforeAll(async () => {
    const config: Config = {
      databaseUrl: url!,
      authBaseURL: API,
      authSecret: 'a'.repeat(32),
      trustedOrigins: [ADMIN, API],
      credentialStoreKey: Buffer.alloc(32, 1).toString('base64'),
      adminAppUrl: ADMIN,
      deliveryExpirySeconds: 3600,
      memberImageMaxBytes: 1_000_000,
      memberFileMaxBytes: 1_000_000,
      logging: { level: 'error' },
      outbox: { enabled: false },
    };
    container = await buildContainer(config, {
      adapters: {
        email: { send: async () => {} },
        templates: {
          render: async (id, ctx, params) => {
            if (id === 'studentInvite') {
              invites.set(ctx.recipient.email, (params as { inviteUrl: string }).inviteUrl);
            }
            return { subject: id, html: id, text: id };
          },
        },
      },
    });
    app = await buildServer(
      {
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
      },
      container,
    );
    const caller = async (req: {
      resolvedCaller?: { orgId: string; orgUserId: string | null };
    }) => ({
      orgId: req.resolvedCaller?.orgId ?? null,
      orgUserId: req.resolvedCaller?.orgUserId ?? null,
    });
    app.route({
      method: ['GET', 'POST'],
      url: '/probe/org',
      schema: { hide: true },
      preHandler: app.requireOrgSession,
      handler: caller,
    });
    app.route({
      method: ['GET', 'POST'],
      url: '/probe/session',
      schema: { hide: true },
      preHandler: app.requireSession,
      handler: caller,
    });
    await app.ready();

    acmeId = await organization(await sign('sign-up', 'Sarah', ADMIN), 'Acme', LEARN);
    await organization(await sign('sign-up', 'Liam', ADMIN), 'Globex', GLOBEX);
    people.sarah = await sign('sign-in', 'Sarah', LEARN);
    const email = `james-${tag}@example.com`;
    const invited = await call('POST', '/api/organizations/invites', {
      cookie: people.sarah,
      origin: LEARN,
      body: { email },
    });
    expect(invited.statusCode).toBe(201);
    const joining = await sign('sign-up', 'James', LEARN);
    const accepted = await call('POST', '/api/organizations/invites/accept', {
      cookie: joining,
      origin: LEARN,
      body: { token: new URL(invites.get(email)!).searchParams.get('token') },
    });
    expect(accepted.statusCode).toBe(200);
    people.james = await sign('sign-in', 'James', LEARN);
    const me = await call('GET', '/probe/org', { cookie: people.james, origin: LEARN });
    jamesId = (me.json() as { orgUserId: string }).orgUserId;
    expect(jamesId).toBeTruthy();
    const key = await call('POST', '/api/access/api-keys', {
      cookie: people.sarah,
      origin: LEARN,
      body: { name: 'reads', role: 'admin' },
    });
    expect(key.statusCode).toBe(201);
    apiKey = (key.json() as { key: string }).key;

    const db = createDb(url!);
    const connection = await db.$client.connect();
    const driver = Object.getPrototypeOf(connection) as { query: (...args: unknown[]) => unknown };
    connection.release();
    await db.$client.end();
    const query = driver.query;
    vi.spyOn(driver, 'query').mockImplementation(function (this: unknown, ...args: unknown[]) {
      const sent = args[0] as string | { text: string };
      const text = typeof sent === 'string' ? sent : sent.text;
      if (text !== 'set jit = off') {
        statements.push(text);
      }
      return query.apply(this, args);
    });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await app?.close();
  });

  for (const [from, origin] of [
    ["an app's domain", LEARN],
    ['the admin app', ADMIN],
  ] as const) {
    for (const method of ['GET', 'POST'] as const) {
      for (const path of ['/probe/org', '/probe/session']) {
        it(`are two for a ${method} from ${from} to ${path}`, async () => {
          const answer = await reads(method, path, { cookie: people.james, origin });
          expect(answer.status).toBe(200);
          expect(answer.body).toEqual({ orgId: acmeId, orgUserId: jamesId });
          expect(answer.statements).toHaveLength(2);
          expect(answer.statements[0]).toMatch(/"ba_session".*"ba_user"/s);
          expect(answer.statements[1]).toMatch(/organizations.*users.*org_users.*apps/s);
        });
      }
    }
  }

  it("refuse a session on another organization's domain in the same two", async () => {
    for (const method of ['GET', 'POST'] as const) {
      for (const path of ['/probe/org', '/probe/session']) {
        const answer = await reads(method, path, { cookie: people.james, origin: GLOBEX });
        expect(answer.status).toBe(401);
        expect(answer.body).toMatchObject({ message: ANOTHER });
        expect(answer.statements).toHaveLength(2);
      }
    }
  });

  it('refuse a cookie write from an origin of no app, signed in or not', async () => {
    for (const path of ['/probe/org', '/probe/session']) {
      for (const cookie of [people.james, 'better-auth.session_token=none']) {
        const answer = await reads('POST', path, { cookie, origin: STRANGER });
        expect(answer.status).toBe(403);
        expect(answer.body).toMatchObject({ message: 'The request origin is not allowed' });
      }
      const signedOut = await call('POST', path, {
        cookie: 'better-auth.session_token=none',
        origin: LEARN,
      });
      expect(signedOut.statusCode).toBe(401);
      const nowhere = await reads('POST', path, { cookie: people.james });
      expect(nowhere.status).toBe(403);
      expect(nowhere.statements).toEqual([]);
    }
    const read = await reads('GET', '/probe/org', { cookie: people.james, origin: STRANGER });
    expect(read.status).toBe(200);
  });

  it('take one lookup for the caller behind an API key', async () => {
    const answer = await reads('GET', '/probe/org', { key: apiKey });
    expect(answer.body).toMatchObject({ orgId: acmeId });
    expect(answer.statements.filter((text) => !text.includes('"ba_apikey"'))).toHaveLength(1);
  });

  it('show a changed role on the next request', async () => {
    const role = async () => {
      const answer = await reads('GET', '/api/access/permissions', {
        cookie: people.james,
        origin: LEARN,
      });
      expect(answer.statements).toHaveLength(2);
      return (answer.body as { orgRole: { key: string } }).orgRole.key;
    };
    const give = async (roleKey: string) => {
      const res = await call('PUT', `/api/organizations/people/${jamesId}/roles/org`, {
        cookie: people.sarah,
        origin: LEARN,
        body: { roleKey },
      });
      expect(res.statusCode).toBeLessThan(300);
    };
    expect(await role()).toBe('member');
    await give('instructor');
    expect(await role()).toBe('instructor');
    await give('member');
    expect(await role()).toBe('member');
  });

  it('refuse a session on the next request after it signs out', async () => {
    const cookie = await sign('sign-in', 'James', LEARN);
    expect((await call('GET', '/probe/org', { cookie, origin: LEARN })).statusCode).toBe(200);
    const out = await call('POST', '/api/auth/sign-out', { cookie, origin: LEARN, body: {} });
    expect(out.statusCode).toBe(200);
    for (const method of ['GET', 'POST'] as const) {
      expect((await call(method, '/probe/org', { cookie, origin: LEARN })).statusCode).toBe(401);
    }
  });

  it('refuse a person on the next request after they are removed', async () => {
    const removed = await call('DELETE', `/api/organizations/people/${jamesId}`, {
      cookie: people.sarah,
      origin: LEARN,
    });
    expect(removed.statusCode).toBeLessThan(300);
    for (const method of ['GET', 'POST'] as const) {
      const answer = await reads(method, '/probe/org', { cookie: people.james, origin: LEARN });
      expect(answer.status).toBe(401);
      expect(answer.body).toMatchObject({ message: 'You are not a member of this organization' });
    }
  });
});
