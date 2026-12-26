import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createDb } from '@headless-lms/adapter-db';
import { hashInviteToken } from '@headless-lms/core/shared/invite-token';
import { PlatformOrganization } from '../http/schemas/index.js';
import { buildServer } from '../http/server.js';
import { buildContainer, type Config } from './container.js';

const url = process.env.TEST_DATABASE_URL;

const tag = Math.random().toString(36).slice(2, 10);
const API = 'https://api.platform.test';
const ADMIN = 'https://admin.platform.test';
const PLATFORM_KEY = 'p'.repeat(40);
const PASSWORD = 'correct horse battery';
const emailOf = (name: string) => `${name.toLowerCase()}-${tag}@example.com`;

type Settings = Pick<Config, 'disableSignUp'>;

describe.skipIf(!url)('disabling sign-up, end to end on Postgres', () => {
  const servers: FastifyInstance[] = [];
  let pool: ReturnType<typeof createDb>['$client'];

  async function serve(settings: Settings): Promise<FastifyInstance> {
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
      platform: { key: PLATFORM_KEY, accountEmail: emailOf('platform') },
      ...settings,
    };
    const container = await buildContainer(config, {
      adapters: {
        email: { send: async () => {} },
        templates: { render: async (id) => ({ subject: id, html: id, text: id }) },
      },
    });
    const app = await buildServer(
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
    await app.ready();
    servers.push(app);
    return app;
  }

  const post = (
    app: FastifyInstance,
    path: string,
    body: object,
    headers: Record<string, string> = {},
  ) =>
    app.inject({
      method: 'POST',
      url: path,
      headers: { origin: ADMIN, ...headers },
      payload: body,
    });

  const signUp = (
    app: FastifyInstance,
    name: string,
    email = emailOf(name),
    fullName = `${name} Lee`,
  ) => post(app, '/api/auth/sign-up/email', { email, password: PASSWORD, name: fullName });

  const cookieOf = (res: Awaited<ReturnType<typeof post>>) =>
    [res.headers['set-cookie'] ?? []]
      .flat()
      .map((line) => line.split(';')[0])
      .join('; ');

  async function provision(app: FastifyInstance, slug: string) {
    const res = await post(
      app,
      '/api/platform/organizations',
      {
        name: slug,
        slug: `${slug}-${tag}`,
        platformAccount: { firstName: 'Sarah', lastName: 'Lee', email: emailOf('sarah') },
      },
      { authorization: `Bearer ${PLATFORM_KEY}` },
    );
    expect(res.statusCode).toBe(201);
    return PlatformOrganization.parse(res.json());
  }

  async function invite(
    app: FastifyInstance,
    key: string,
    name: string,
    person: { firstName?: string; lastName?: string } = {},
  ): Promise<string> {
    const email = emailOf(name);
    const res = await post(
      app,
      '/api/organizations/invites',
      { email, roleKey: 'member', sendEmail: false, ...person },
      { 'x-api-key': key },
    );
    expect(res.statusCode).toBe(201);
    const token = `token-${name}-${tag}`;
    await pool.query('update invites set token_hash = $1 where email = $2', [
      hashInviteToken(token),
      email,
    ]);
    return token;
  }

  const accounts = async (email: string) =>
    (await pool.query('select id from users where email = $1 and external_id is not null', [email]))
      .rowCount;

  const installation = async (app: FastifyInstance) => {
    const res = await app.inject({ method: 'GET', url: '/api/installation' });
    expect(res.statusCode).toBe(200);
    return res.json();
  };

  beforeAll(() => {
    pool = createDb(url!).$client;
  });

  afterAll(async () => {
    await Promise.all(servers.map((app) => app.close()));
    await pool?.end();
  });

  describe.each([{}, { disableSignUp: false }])('with %j', (settings) => {
    let app: FastifyInstance;

    beforeAll(async () => {
      app = await serve(settings);
    });

    it('says that sign-up is open', async () => {
      expect(await installation(app)).toEqual({ signUpDisabled: false });
    });

    it('lets anyone sign up and create an organization they own', async () => {
      const name = 'disableSignUp' in settings ? 'Ella' : 'Emma';
      const signedUp = await signUp(app, name);
      expect(signedUp.statusCode).toBe(200);

      const created = await post(
        app,
        '/api/organizations',
        { name: 'Acme', slug: `${name.toLowerCase()}-${tag}` },
        { cookie: cookieOf(signedUp) },
      );
      expect(created.statusCode).toBe(201);
    });
  });

  describe('with sign-up disabled', () => {
    let app: FastifyInstance;
    let key: string;

    beforeAll(async () => {
      app = await serve({ disableSignUp: true });
      key = (await provision(app, 'yoga')).apiKey.key;
    });

    it('says so to a caller with no session', async () => {
      expect(await installation(app)).toEqual({ signUpDisabled: true });
    });

    it('refuses a person with no invite and stores nothing of them', async () => {
      const refused = await signUp(app, 'Liam');

      expect(refused.statusCode).toBe(403);
      expect(refused.json()).toMatchObject({
        code: 'SIGN_UP_BY_INVITATION',
        message: 'Sign-up is by invitation only',
      });
      expect(refused.headers['set-cookie']).toBeUndefined();
      expect(
        (await pool.query('select 1 from users where email = $1', [emailOf('Liam')])).rowCount,
      ).toBe(0);
    });

    it('lets an invited person sign up, whatever the case of the address, and accept', async () => {
      const token = await invite(app, key, 'James');

      const signedUp = await signUp(app, 'James', emailOf('James').toUpperCase());
      expect(signedUp.statusCode).toBe(200);
      const cookie = cookieOf(signedUp);
      const accepted = await post(app, '/api/organizations/invites/accept', { token }, { cookie });
      expect(accepted.statusCode).toBe(200);

      const org = await app.inject({
        method: 'GET',
        url: '/api/organizations/current',
        headers: { origin: ADMIN, cookie },
      });
      expect(org.json()).toMatchObject({ slug: `yoga-${tag}` });
    });

    it('keeps every word of the name of an invited person', async () => {
      const namesOf = async (name: string) =>
        (
          await pool.query('select first_name, last_name from users where email = $1', [
            emailOf(name),
          ])
        ).rows;
      const person = { firstName: 'Mary Jane', lastName: 'van der Merwe' };
      const token = await invite(app, key, 'Mary', person);
      const cookie = cookieOf(
        await signUp(app, 'Mary', emailOf('Mary'), 'Mary Jane van der Merwe'),
      );
      const accepted = await post(app, '/api/organizations/invites/accept', { token }, { cookie });
      expect(accepted.statusCode).toBe(200);
      expect(await namesOf('Mary')).toEqual([
        { first_name: 'Mary Jane', last_name: 'van der Merwe' },
      ]);

      await invite(app, key, 'Anna', person);
      await signUp(app, 'Anna', emailOf('Anna'), 'Anna  Maria Smith');
      expect(await namesOf('Anna')).toEqual([{ first_name: 'Anna', last_name: 'Maria Smith' }]);
    });

    it('refuses an invited person whose invite expired or was canceled', async () => {
      await invite(app, key, 'Olivia');
      await pool.query('update invites set expires_at = $1 where email = $2', [
        new Date(Date.now() - 60_000),
        emailOf('Olivia'),
      ]);
      expect((await signUp(app, 'Olivia')).statusCode).toBe(403);

      await pool.query("update invites set expires_at = $1, status = 'canceled' where email = $2", [
        new Date(Date.now() + 60_000),
        emailOf('Olivia'),
      ]);
      expect((await signUp(app, 'Olivia')).statusCode).toBe(403);
      expect(await accounts(emailOf('Olivia'))).toBe(0);
    });

    it('refuses an organization created by a signed-in person', async () => {
      const token = await invite(app, key, 'Grace');
      const cookie = cookieOf(await signUp(app, 'Grace'));
      const body = { name: 'Mine', slug: `mine-${tag}` };

      const before = await post(app, '/api/organizations', body, { cookie });
      expect(before.statusCode).toBe(403);
      expect(before.json()).toEqual({
        error: 'forbidden',
        message: 'You cannot create an organization here',
      });

      await post(app, '/api/organizations/invites/accept', { token }, { cookie });
      expect((await post(app, '/api/organizations', body, { cookie })).statusCode).toBe(403);
      expect((await post(app, '/api/auth/organization/create', body, { cookie })).statusCode).toBe(
        403,
      );
      expect(
        (await pool.query('select 1 from organizations where slug = $1', [body.slug])).rowCount,
      ).toBe(0);
    });

    it('still creates organizations with the platform key', async () => {
      const { organization, apiKey } = await provision(app, 'pilates');

      const people = await app.inject({
        method: 'GET',
        url: '/api/organizations/people',
        headers: { 'x-api-key': apiKey.key },
      });
      expect(organization.slug).toBe(`pilates-${tag}`);
      expect((people.json() as { total: number }).total).toBe(1);
    });

    it('opens no other way to an account', async () => {
      const email = emailOf('Noah');
      const callbackURL = `${ADMIN}/`;
      await post(app, '/api/auth/sign-in/magic-link', { email, callbackURL });
      await post(app, '/api/auth/request-password-reset', { email, redirectTo: callbackURL });
      const social = await post(app, '/api/auth/sign-in/social', {
        provider: 'google',
        callbackURL,
      });

      expect(social.statusCode).toBe(404);
      expect(await accounts(email)).toBe(0);
    });
  });
});
