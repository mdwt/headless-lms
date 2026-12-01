import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  CourseLearnersPage,
  EnrollmentSeries,
  EntitlementsPage,
  EventAttendeesPage,
} from '../http/schemas/index.js';
import { buildServer } from '../http/server.js';
import type { ServerConfig } from '../http/config.js';
import { buildContainer, type Config } from './container.js';

const url = process.env.TEST_DATABASE_URL;

const tag = Math.random().toString(36).slice(2, 10);
const API = 'https://api.platform.test';
const ADMIN = 'https://admin.platform.test';
const DAY = 86_400_000;

describe.skipIf(!url)('grants of an organization, end to end on Postgres', () => {
  let app: FastifyInstance;
  const cookies = new Map<string, string>();
  const emails = {
    sarah: `sarah-${tag}@example.com`,
    james: `james-${tag}@example.com`,
  };
  let sarah = '';
  let james = '';
  let course = '';
  let event = '';
  let bundle = '';

  async function call(method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, body?: unknown) {
    const res = await app.inject({
      method,
      url: path,
      headers: {
        origin: ADMIN,
        ...(cookies.size > 0 && {
          cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join('; '),
        }),
      },
      ...(body !== undefined && { payload: body as object }),
    });
    const setCookies = res.headers['set-cookie'];
    for (const line of setCookies ? [setCookies].flat() : []) {
      const [pair, ...attributes] = line.split(';');
      const [key, ...value] = pair!.split('=');
      if (attributes.some((attribute) => /max-age=0/i.test(attribute))) {
        cookies.delete(key!.trim());
      } else {
        cookies.set(key!.trim(), value.join('='));
      }
    }
    return res;
  }

  async function created(path: string, body: unknown): Promise<string> {
    const res = await call('POST', path, body);
    expect(res.statusCode, path).toBe(201);
    return (res.json() as { id: string }).id;
  }

  const grant = (orgUserId: string, target: { contentId?: string; bundleId?: string }) =>
    call('POST', '/api/entitlements', { orgUserId, ...target, expiresAt: null });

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
    const container = await buildContainer(config, {
      adapters: {
        email: { send: async () => {} },
        templates: { render: async (id) => ({ subject: id, html: id, text: id }) },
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

    const signedUp = await call('POST', '/api/auth/sign-up/email', {
      email: emails.sarah,
      password: 'correct horse battery',
      name: 'Sarah Lee',
    });
    expect(signedUp.statusCode).toBe(200);
    const acme = await call('POST', '/api/organizations', { name: 'Acme', slug: `acme-${tag}` });
    expect(acme.statusCode).toBe(201);
    await call('GET', '/api/auth/get-session?disableCookieCache=true');
    const invited = await call('POST', '/api/organizations/invites', {
      email: emails.james,
      roleKey: 'member',
      sendEmail: false,
    });
    expect(invited.statusCode).toBe(201);
    james = (invited.json() as { orgUserId: string }).orgUserId;
    const owner = await call('GET', '/api/organizations/people?status=active');
    sarah = (owner.json() as { rows: { id: string }[] }).rows[0]!.id;
    course = await created('/api/courses', { title: 'Spanish Basics' });
    event = await created('/api/events', {
      title: 'Conversation practice',
      startsAt: new Date(Date.now() + DAY).toISOString(),
      endsAt: new Date(Date.now() + DAY + 3_600_000).toISOString(),
      timeZone: 'Europe/London',
    });
    const published = await call('PATCH', `/api/events/${event}`, { status: 'published' });
    expect(published.statusCode).toBe(200);
    bundle = await created('/api/bundles', { name: 'Spring pass', contentIds: [course, event] });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('grants a course, a bundle and an event through the one grant command', async () => {
    const toCourse = await grant(james, { contentId: course });
    const toBundle = await grant(james, { bundleId: bundle });
    const registered = await grant(sarah, { contentId: event });

    expect(toCourse.statusCode).toBe(201);
    expect(toCourse.json()).toMatchObject({
      orgUserId: james,
      contentId: course,
      source: 'manual',
    });
    expect(toBundle.statusCode).toBe(201);
    expect(registered.statusCode).toBe(201);
    expect(registered.json()).toMatchObject({ orgUserId: sarah, contentId: event, source: 'self' });
    expect((await grant(sarah, { contentId: event })).json()).toMatchObject({
      error: 'already_registered',
    });
  });

  it('lists the grants with their holders and what each opens', async () => {
    const res = await call('GET', '/api/entitlements?sort=contentTitle');
    const page = EntitlementsPage.parse(res.json());

    expect(res.statusCode).toBe(200);
    expect(page.rows.map((row) => [row.email, row.status, row.target])).toEqual([
      [emails.sarah, 'active', { type: 'event', id: event, title: 'Conversation practice' }],
      [emails.james, 'active', { type: 'course', id: course, title: 'Spanish Basics' }],
      [emails.james, 'active', { type: 'bundle', id: bundle, title: 'Spring pass' }],
    ]);
    expect(page.rows[0]).toMatchObject({ firstName: 'Sarah', lastName: 'Lee' });
    expect(page.rows[1]).toMatchObject({ firstName: null, lastName: null });
    const searched = await call('GET', `/api/entitlements?search=spring&bundleId=${bundle}`);
    expect(EntitlementsPage.parse(searched.json()).total).toBe(1);
    expect((await call('GET', '/api/entitlements?sort=name')).statusCode).toBe(400);
  });

  it("lists the event's attendees, the registered person and the bundle holder", async () => {
    const res = await call('GET', `/api/events/${event}/attendees`);
    const page = EventAttendeesPage.parse(res.json());

    expect(res.statusCode).toBe(200);
    expect(page.rows.map((row) => [row.orgUserId, row.name, row.source])).toEqual([
      [james, 'A member', 'bundle'],
      [sarah, 'Sarah Lee', 'self'],
    ]);
    expect((await call('GET', `/api/events/${course}/attendees`)).statusCode).toBe(404);
  });

  it("lists the course's learners once each, with the grant shown for them", async () => {
    const res = await call('GET', `/api/courses/${course}/learners`);
    const page = CourseLearnersPage.parse(res.json());

    expect(res.statusCode).toBe(200);
    expect(page).toMatchObject({ total: 1, counts: { active: 1, expired: 0, revoked: 0 } });
    expect(page.rows[0]).toMatchObject({
      id: james,
      email: emails.james,
      status: 'active',
      totalActivities: 0,
      progress: 0,
    });
    expect((await call('GET', `/api/courses/${event}/learners`)).statusCode).toBe(404);
  });

  it('counts the grants made today, for the organization and for one item', async () => {
    const all = EnrollmentSeries.parse(
      (await call('GET', '/api/entitlements/series?days=2')).json(),
    );
    const forCourse = EnrollmentSeries.parse(
      (await call('GET', `/api/entitlements/series?days=2&contentId=${course}`)).json(),
    );

    expect(all.map((point) => point.count)).toEqual([0, 3]);
    expect(forCourse.map((point) => point.count)).toEqual([0, 2]);
    expect((await call('GET', '/api/entitlements/series?contentId=crs_missing')).statusCode).toBe(
      404,
    );
  });

  it('revokes through the one revoke command, and the lists follow', async () => {
    const left = await call('POST', '/api/entitlements/revoke', {
      orgUserId: sarah,
      contentId: event,
    });
    const revoked = await call('POST', '/api/entitlements/revoke', {
      orgUserId: james,
      contentId: course,
    });

    expect(left.statusCode).toBe(200);
    expect(revoked.statusCode).toBe(200);
    expect(
      EventAttendeesPage.parse((await call('GET', `/api/events/${event}/attendees`)).json()).total,
    ).toBe(1);
    expect(
      EntitlementsPage.parse((await call('GET', '/api/entitlements?status=revoked')).json()).total,
    ).toBe(2);
    const learners = CourseLearnersPage.parse(
      (await call('GET', `/api/courses/${course}/learners`)).json(),
    );
    expect(learners.rows[0]).toMatchObject({ id: james, status: 'active', source: 'manual' });
    expect(learners.counts).toEqual({ active: 1, expired: 0, revoked: 0 });
  });

  it('no longer serves the routes this replaced', async () => {
    for (const [method, path] of [
      ['GET', '/api/overview/enrollments'],
      ['GET', `/api/courses/${course}/analytics/enrollments`],
      ['POST', `/api/events/${event}/attendees`],
      ['POST', `/api/member/events/${event}/register`],
      ['POST', `/api/member/events/${event}/unregister`],
    ] as const) {
      expect((await call(method, path, method === 'POST' ? {} : undefined)).statusCode, path).toBe(
        404,
      );
    }
  });
});
