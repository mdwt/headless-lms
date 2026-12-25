import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../http/server.js';
import type { ServerConfig } from '../http/config.js';
import { buildContainer, type Config } from './container.js';

const url = process.env.TEST_DATABASE_URL;

const tag = Math.random().toString(36).slice(2, 10);
const API = 'https://api.platform.test';
const ADMIN = 'https://admin.platform.test';
const PEOPLE = '/api/organizations/people';

type PersonRow = {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  status: string;
  joinedAt: string | null;
  invitedAt: string | null;
  orgRole: { key: string; name: string };
  isOwner: boolean;
  items: { contentId: string; title: string; roleKey: string; roleName: string }[];
};
type Page<Row> = { rows: Row[]; total: number; page: number; pageSize: number };

describe.skipIf(!url)('the people of an organization, end to end on Postgres', () => {
  let app: FastifyInstance;
  const cookies = new Map<string, string>();
  const emails = {
    sarah: `sarah-${tag}@example.com`,
    james: `james-${tag}@example.com`,
    emma: `emma-${tag}@example.com`,
  };
  let james = '';
  let emma = '';
  let course = '';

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

  async function invite(email: string, roleKey: string): Promise<string> {
    const res = await call('POST', '/api/organizations/invites', {
      email,
      roleKey,
      sendEmail: false,
    });
    expect(res.statusCode).toBe(201);
    return (res.json() as { id: string }).id;
  }

  const people = async (query = '') =>
    (await call('GET', `${PEOPLE}${query}`)).json() as Page<PersonRow>;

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
    james = await invite(emails.james, 'member');
    emma = await invite(emails.emma, 'instructor');
    const created = await call('POST', '/api/courses', { title: 'Spanish Basics' });
    expect(created.statusCode).toBe(201);
    course = (created.json() as { id: string }).id;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('lists the owner and the invited people in one shape', async () => {
    const page = await people();

    expect(page).toMatchObject({ total: 3, page: 1, pageSize: 20 });
    expect(page.rows.map((row) => [row.email, row.status, row.orgRole.key, row.isOwner])).toEqual([
      [emails.sarah, 'active', 'owner', true],
      [emails.emma, 'invited', 'instructor', false],
      [emails.james, 'invited', 'member', false],
    ]);
    expect(page.rows[0]).toMatchObject({ firstName: 'Sarah', invitedAt: null });
    expect(page.rows[0]!.joinedAt).not.toBeNull();
    expect(page.rows[1]).toMatchObject({ id: emma, firstName: null, joinedAt: null });
    expect(page.rows[1]!.invitedAt).not.toBeNull();
  });

  it('answers a role given on a course with the person and the title of the course', async () => {
    const res = await call('PUT', `${PEOPLE}/${james}/roles/content/${course}`, {
      roleKey: 'instructor',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      id: james,
      orgRole: { key: 'member', name: 'Member' },
      items: [
        {
          contentId: course,
          contentType: 'course',
          title: 'Spanish Basics',
          roleKey: 'instructor',
          roleName: 'Instructor',
        },
      ],
    });
    expect((await call('GET', `${PEOPLE}/${james}`)).json()).toEqual(res.json());
    expect((await call('GET', `${PEOPLE}/ou_missing`)).statusCode).toBe(404);
  });

  it('filters, searches and pages the list in the database', async () => {
    expect((await people('?orgRole=member')).rows.map((row) => row.id)).toEqual([james]);
    expect((await people('?team=false')).total).toBe(0);
    expect((await people('?status=invited&status=active&team=true')).total).toBe(3);
    expect((await people(`?search=emma-${tag}`)).rows.map((row) => row.id)).toEqual([emma]);
    expect((await people(`?withoutAccessTo=${course}&status=invited`)).total).toBe(2);
    expect(await people('?page=2&pageSize=2&sort=-status')).toMatchObject({
      total: 3,
      page: 2,
      pageSize: 2,
      rows: [{ email: emails.sarah }],
    });
    expect((await call('GET', `${PEOPLE}?sort=shoeSize`)).statusCode).toBe(400);
  });

  it('pages the holders of a role on the course', async () => {
    const res = await call('GET', `/api/organizations/content/${course}/roles`);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      rows: [
        {
          orgUserId: james,
          roleKey: 'instructor',
          roleName: 'Instructor',
          contentId: course,
          contentType: 'course',
          firstName: null,
          lastName: null,
          email: emails.james,
          image: null,
          communityMember: null,
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    });
  });

  it('counts the holders of each role once, Member and invited people included', async () => {
    const roles = (await call('GET', '/api/organizations/roles')).json() as {
      key: string;
      holders: number;
    }[];

    expect(roles.map((role) => [role.key, role.holders])).toEqual([
      ['owner', 1],
      ['admin', 0],
      ['instructor', 2],
      ['moderator', 0],
      ['member', 1],
    ]);
  });

  it('answers a renamed role with its holders, and shows the new name on people', async () => {
    const renamed = await call('PATCH', '/api/organizations/roles/instructor', { name: 'Tutor' });

    expect(renamed.statusCode).toBe(200);
    expect(renamed.json()).toMatchObject({ key: 'instructor', name: 'Tutor', holders: 2 });
    expect((await call('GET', '/api/organizations/roles/instructor')).json()).toEqual(
      renamed.json(),
    );
    const page = await people('?orgRole=instructor,member&sort=role');
    expect(page.rows.map((row) => [row.id, row.orgRole.name, row.items[0]?.roleName])).toEqual([
      [james, 'Member', 'Tutor'],
      [emma, 'Tutor', undefined],
    ]);
  });

  it('shows an invited person by the name on their invite at once, after a resend, and after a new invite', async () => {
    const email = `grace-${tag}@example.com`;
    const created = await call('POST', '/api/organizations/invites', {
      email,
      roleKey: 'admin',
      firstName: 'Grace',
      lastName: 'Hall',
      sendEmail: false,
    });
    expect(created.statusCode).toBe(201);
    const grace = (created.json() as { id: string }).id;
    const named = async () =>
      (await people(`?email=${email}`)).rows.map((row) => [
        row.id,
        row.firstName,
        row.lastName,
        row.status,
      ]);

    expect(await named()).toEqual([[grace, 'Grace', 'Hall', 'invited']]);
    expect((await people('?search=grace hall')).rows.map((row) => row.id)).toEqual([grace]);
    expect((await call('POST', `${PEOPLE}/${grace}/invite/resend`, {})).statusCode).toBe(204);
    expect(await named()).toEqual([[grace, 'Grace', 'Hall', 'invited']]);
    await call('POST', '/api/organizations/invites', { email, roleKey: 'admin', sendEmail: false });
    expect(await named()).toEqual([[grace, 'Grace', 'Hall', 'invited']]);
    await call('POST', '/api/organizations/invites', {
      email,
      roleKey: 'admin',
      firstName: 'Gracie',
      sendEmail: false,
    });
    expect(await named()).toEqual([[grace, 'Gracie', null, 'invited']]);
  });

  it('no longer serves the student list, the student and the roles of a person', async () => {
    for (const path of ['/api/students', `/api/students/${james}`, `${PEOPLE}/${james}/roles`]) {
      expect((await call('GET', path)).statusCode).toBe(404);
    }
  });
});
