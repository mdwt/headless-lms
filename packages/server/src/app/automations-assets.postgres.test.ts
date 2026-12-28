import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { WebhookRequest } from '@headless-lms/core/automations';
import type { DomainEvent, EmailTemplateId, ObjectStorage } from '@headless-lms/core/shared/ports';
import { buildServer } from '../http/server.js';
import type { ServerConfig } from '../http/config.js';
import { buildContainer, type Config, type Container } from './container.js';

const url = process.env.TEST_DATABASE_URL;

const tag = Math.random().toString(36).slice(2, 10);
const API = 'https://api.platform.test';
const ADMIN = 'https://admin.platform.test';
const LEARN = `https://learn.acme-${tag}.test`;
const PASSWORD = 'correct horse battery';

class Person {
  cookies = new Map<string, string>();

  constructor(
    readonly name: string,
    readonly origin: string,
    readonly email = `${name.toLowerCase()}-${tag}@example.com`,
  ) {}

  get cookie(): string {
    return [...this.cookies].map(([key, value]) => `${key}=${value}`).join('; ');
  }

  keep(setCookies: string[]): void {
    for (const line of setCookies) {
      const [pair, ...attributes] = line.split(';');
      const [key, ...value] = pair!.split('=');
      if (attributes.some((attribute) => /max-age=0/i.test(attribute))) {
        this.cookies.delete(key!.trim());
      } else {
        this.cookies.set(key!.trim(), value.join('='));
      }
    }
  }
}

type Asset = {
  id: string;
  source: string;
  status: string;
  url: string | null;
  downloadUrl: string | null;
};
type Ticket = { asset: Asset; protocol: string; uploadUrl: string; method: string };

describe.skipIf(!url)(
  'workflows, webhooks, integrations, uploads, devices and the profile, end to end on Postgres',
  () => {
    let container: Container;
    let app: FastifyInstance;
    const invites = new Map<string, string>();
    const stored = new Map<string, { size: number; contentType: string }>();
    const delivered: WebhookRequest[] = [];
    const sarah = new Person('Sarah', ADMIN);
    const james = new Person('James', LEARN);
    let orgId = '';

    const storage: ObjectStorage = {
      uploadExpirySeconds: 300,
      presignUpload: async ({ key }) => ({
        url: `https://storage.test/put/${key}`,
        method: 'PUT',
        key,
        expiresInSeconds: 300,
        headers: {},
      }),
      presignDownload: async ({ key, downloadFilename }) =>
        `https://storage.test/get/${key}${downloadFilename ? `?as=${downloadFilename}` : ''}`,
      stat: async (key) => {
        const object = stored.get(key);
        return object ? { key, ...object } : null;
      },
      readStart: async (key) =>
        stored.get(key)?.contentType === 'image/png'
          ? new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
          : new Uint8Array(),
      list: async (prefix) =>
        [...stored]
          .filter(([key]) => key.startsWith(prefix))
          .map(([key, object]) => ({ key, ...object })),
      copy: async ({ from, to }) => {
        stored.set(to, stored.get(from)!);
      },
      publish: async ({ from, to }) => {
        stored.set(to, stored.get(from)!);
      },
      publicUrl: (key) => `https://cdn.test/${key}`,
      remove: async (key) => {
        stored.delete(key);
      },
    };

    async function call(
      as: Person,
      method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
      path: string,
      body?: unknown,
    ) {
      const res = await app.inject({
        method,
        url: path,
        headers: { origin: as.origin, ...(as.cookie && { cookie: as.cookie }) },
        ...(body !== undefined && { payload: body as object }),
      });
      const setCookies = res.headers['set-cookie'];
      as.keep(setCookies ? [setCookies].flat() : []);
      return res;
    }

    const signUp = (person: Person) =>
      call(person, 'POST', '/api/auth/sign-up/email', {
        email: person.email,
        password: PASSWORD,
        name: `${person.name} Lee`,
      });

    async function upload(as: Person, body: Record<string, unknown>, size: number) {
      const res = await call(as, 'POST', '/api/assets', body);
      expect(res.statusCode).toBe(201);
      const ticket = res.json() as Ticket;
      stored.set(ticket.uploadUrl.replace('https://storage.test/put/', ''), {
        size,
        contentType: String(body.contentType),
      });
      return ticket;
    }

    beforeAll(async () => {
      const pluginsDir = await mkdtemp(join(tmpdir(), 'integrations-'));
      await mkdir(join(pluginsDir, 'mailer'));
      await writeFile(
        join(pluginsDir, 'mailer', 'index.js'),
        `module.exports = {
          id: "mailer",
          configSchema: () => ({ type: "object" }),
          secretsSchema: () => ({ type: "object" }),
          validateConfig: () => ({ ok: true }),
          actions: [],
        };`,
      );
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
        pluginsDir,
        adapters: {
          email: { send: async () => {} },
          templates: {
            render: async (id: EmailTemplateId, ctx, params) => {
              const inviteUrl = (params as { inviteUrl?: string }).inviteUrl;
              if (inviteUrl) {
                invites.set(ctx.recipient.email, inviteUrl);
              }
              return { subject: id, html: id, text: id };
            },
          },
          storage,
          webhooks: {
            send: async (request) => {
              delivered.push(request);
              return { status: 200 };
            },
          },
          push: { fcm: { serviceAccount: { project_id: 'acme' } } },
          pushSender: { send: async () => ({ accepted: true, deadDeviceIds: [] }) },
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

      expect((await signUp(sarah)).statusCode).toBe(200);
      const acme = await call(sarah, 'POST', '/api/organizations', {
        name: 'Acme',
        slug: `acme-${tag}`,
      });
      expect(acme.statusCode).toBe(201);
      orgId = (acme.json() as { id: string }).id;
      await call(sarah, 'GET', '/api/auth/get-session?disableCookieCache=true');
      const learn = await call(sarah, 'POST', '/api/apps', {
        name: 'Acme',
        slug: 'acme',
        domain: LEARN,
        courses: true,
        community: true,
      });
      expect(learn.statusCode).toBe(201);
      const invited = await call(sarah, 'POST', '/api/organizations/invites', {
        email: james.email,
      });
      expect(invited.statusCode).toBe(201);
      const inviteUrl = new URL(invites.get(james.email)!);
      expect(inviteUrl.origin).toBe(LEARN);
      expect((await signUp(james)).statusCode).toBe(200);
      const accepted = await call(james, 'POST', '/api/organizations/invites/accept', {
        token: inviteUrl.searchParams.get('token'),
      });
      expect(accepted.statusCode).toBe(200);
      await call(james, 'GET', '/api/auth/get-session?disableCookieCache=true');
    });

    afterAll(async () => {
      await app?.close();
    });

    describe('workflows and webhooks', () => {
      let workflow = '';
      let webhook = '';

      it('answers a created workflow as the workflow read, and lists workflows only', async () => {
        const created = await call(sarah, 'POST', '/api/automations', {
          name: 'Welcome email',
          triggers: ['entitlement.created'],
          actions: [{ type: 'sendEmail', input: { template: 'accessGranted' } }],
        });

        expect(created.statusCode).toBe(201);
        expect(created.json()).toEqual({
          orgId,
          id: expect.stringMatching(/^atm_/),
          name: 'Welcome email',
          description: null,
          triggers: ['entitlement.created'],
          actions: [{ type: 'sendEmail', input: { template: 'accessGranted' } }],
          enabled: true,
          filter: null,
          createdAt: expect.any(String),
          updatedAt: expect.any(String),
        });
        workflow = (created.json() as { id: string }).id;
        expect((await call(sarah, 'GET', `/api/automations/${workflow}`)).json()).toEqual(
          created.json(),
        );

        const hook = await call(sarah, 'POST', '/api/automations/webhooks', {
          url: 'https://hooks.example.com/lms',
          events: ['entitlement.created'],
          description: 'CRM sync',
        });
        expect(hook.statusCode).toBe(201);
        const { secret, ...shown } = hook.json() as { id: string; secret: string };
        expect(secret).toMatch(/^whsec_/);
        webhook = shown.id;
        expect(shown).toEqual({
          orgId,
          id: webhook,
          url: 'https://hooks.example.com/lms',
          events: ['entitlement.created'],
          description: 'CRM sync',
          enabled: true,
          createdAt: expect.any(String),
          updatedAt: expect.any(String),
        });

        expect((await call(sarah, 'GET', '/api/automations')).json()).toEqual({
          rows: [created.json()],
          total: 1,
          page: 1,
          pageSize: 20,
        });
        expect((await call(sarah, 'GET', '/api/automations/webhooks')).json()).toEqual({
          rows: [shown],
          total: 1,
          page: 1,
          pageSize: 20,
        });
        expect((await call(sarah, 'GET', `/api/automations/webhooks/${webhook}`)).json()).toEqual(
          shown,
        );
        expect((await call(sarah, 'GET', `/api/automations/${webhook}`)).statusCode).toBe(404);
        expect((await call(sarah, 'GET', `/api/automations/webhooks/${workflow}`)).statusCode).toBe(
          404,
        );
        expect(
          (await call(sarah, 'GET', `/api/automations/webhooks/${webhook}/secret`)).json(),
        ).toEqual({ secret });
      });

      it('answers an update with the workflow or the webhook as read afterwards', async () => {
        const paused = await call(sarah, 'PATCH', `/api/automations/${workflow}`, {
          enabled: false,
          description: 'Greets a new student',
        });

        expect(paused.statusCode).toBe(200);
        expect(paused.json()).toMatchObject({
          id: workflow,
          enabled: false,
          description: 'Greets a new student',
        });
        expect((await call(sarah, 'GET', `/api/automations/${workflow}`)).json()).toEqual(
          paused.json(),
        );

        const moved = await call(sarah, 'PATCH', `/api/automations/webhooks/${webhook}`, {
          url: 'https://hooks.example.com/v2',
        });
        expect(moved.statusCode).toBe(200);
        expect(moved.json()).toMatchObject({ id: webhook, url: 'https://hooks.example.com/v2' });
        expect(moved.json()).not.toHaveProperty('secret');
        expect((await call(sarah, 'PATCH', `/api/automations/${webhook}`, {})).statusCode).toBe(
          409,
        );
      });

      it('pages the deliveries of a webhook with the public event, and reruns one', async () => {
        const at = '2026-11-01T09:00:00.000Z';
        const event: DomainEvent = {
          type: 'entitlement.created',
          version: 1,
          id: `evt_${tag}`,
          orgId,
          occurredAt: at,
          metadata: { requestId: 'req_1' },
          data: {
            orgId,
            id: 'ent_1',
            orgUserId: 'ou_james',
            bundleId: null,
            contentId: 'crs_1',
            status: 'active',
            source: 'manual',
            grantedAt: at,
            expiresAt: null,
            revokedAt: null,
            createdAt: at,
            updatedAt: at,
          },
        };
        await container.automations.handle(event);

        const runs = `/api/automations/${webhook}/runs`;
        const page = await call(sarah, 'GET', runs);
        expect(page.statusCode).toBe(200);
        const body = page.json() as { rows: { id: string }[]; total: number };
        expect(body).toMatchObject({ total: 1, page: 1, pageSize: 20 });
        expect(body.rows[0]).toEqual({
          orgId,
          id: expect.stringMatching(/^run_/),
          automationId: webhook,
          trigger: 'entitlement.created',
          eventId: event.id,
          event: {
            type: 'entitlement.created',
            version: 1,
            id: event.id,
            orgId,
            occurredAt: at,
            data: expect.objectContaining({ id: 'ent_1', contentId: 'crs_1' }),
          },
          status: 'completed',
          actionResults: [{ index: 0, type: 'deliverWebhook', status: 'completed' }],
          startedAt: expect.any(String),
          finishedAt: expect.any(String),
          createdAt: expect.any(String),
          updatedAt: expect.any(String),
        });
        expect(delivered.map((request) => request.url)).toEqual(['https://hooks.example.com/v2']);
        expect((await call(sarah, 'GET', `${runs}?status=failed`)).json()).toMatchObject({
          rows: [],
          total: 0,
        });
        expect((await call(sarah, 'GET', `${runs}?sort=-finishedAt&pageSize=1`)).statusCode).toBe(
          200,
        );
        expect((await call(sarah, 'GET', `${runs}?sort=shoeSize`)).statusCode).toBe(400);
        expect(
          (await call(sarah, 'GET', `/api/automations/${workflow}/runs`)).json(),
        ).toMatchObject({ rows: [], total: 0 });

        const one = await call(sarah, 'GET', `/api/automations/runs/${body.rows[0]!.id}`);
        expect(one.statusCode).toBe(200);
        expect(one.json()).toEqual(body.rows[0]);

        const again = await call(sarah, 'POST', `/api/automations/runs/${body.rows[0]!.id}/rerun`);
        expect(again.statusCode).toBe(200);
        expect(again.json()).toMatchObject({ id: body.rows[0]!.id, status: 'completed' });
        expect(delivered).toHaveLength(2);
        expect((await call(sarah, 'GET', runs)).json()).toMatchObject({
          total: 1,
          rows: [again.json()],
        });
        expect(
          (await call(sarah, 'POST', '/api/automations/runs/run_missing/rerun')).statusCode,
        ).toBe(404);
        expect((await call(sarah, 'GET', '/api/automations/runs/run_missing')).statusCode).toBe(
          404,
        );
        expect((await call(sarah, 'POST', `${runs}/${body.rows[0]!.id}/rerun`)).statusCode).toBe(
          404,
        );
      });

      it('refuses a member every workflow and webhook read', async () => {
        for (const path of [
          '/api/automations',
          `/api/automations/${workflow}`,
          '/api/automations/webhooks',
          `/api/automations/webhooks/${webhook}`,
          `/api/automations/${webhook}/runs`,
        ]) {
          expect((await call(james, 'GET', path)).statusCode).toBe(403);
        }
      });
    });

    describe('integration connections', () => {
      it('answers every connection without its secrets or a reference to them', async () => {
        const connected = await call(sarah, 'POST', '/api/integrations', {
          integrationId: 'mailer',
          secrets: { apiKey: 'key-1' },
          config: { list: 'news' },
        });

        expect(connected.statusCode).toBe(201);
        const connection = connected.json() as { id: string };
        expect(connection).toEqual({
          orgId,
          id: expect.stringMatching(/^con_/),
          integrationId: 'mailer',
          config: { list: 'news' },
          active: true,
          createdAt: expect.any(String),
          updatedAt: expect.any(String),
        });
        expect((await call(sarah, 'GET', '/api/integrations')).json()).toEqual([connection]);
        const one = `/api/integrations/${connection.id}`;
        expect((await call(sarah, 'GET', one)).json()).toEqual(connection);

        const paused = await call(sarah, 'PATCH', one, { active: false });
        expect(paused.statusCode).toBe(200);
        expect(paused.json()).toMatchObject({ id: connection.id, active: false });
        const reconnected = await call(sarah, 'POST', `${one}/reconnect`, {
          secrets: { apiKey: 'key-2' },
        });
        expect(reconnected.statusCode).toBe(200);
        expect(Object.keys(reconnected.json() as object).sort()).toEqual(
          Object.keys(connection).sort(),
        );
        expect((await call(sarah, 'GET', one)).json()).toEqual(reconnected.json());

        expect((await call(james, 'GET', '/api/integrations')).statusCode).toBe(403);
        expect((await call(james, 'GET', one)).statusCode).toBe(403);
        expect(
          (
            await call(sarah, 'POST', '/api/integrations', {
              integrationId: 'mailer',
              secrets: {},
            })
          ).statusCode,
        ).toBe(409);
        expect((await call(sarah, 'DELETE', one)).statusCode).toBe(204);
        expect((await call(sarah, 'GET', one)).statusCode).toBe(404);
        expect((await call(sarah, 'GET', '/api/integrations')).json()).toEqual([]);
      });
    });

    describe('uploads', () => {
      let library: Asset;
      let photo: Asset;

      it('registers, confirms and lists a library file for a team member', async () => {
        const ticket = await upload(
          sarah,
          { filename: 'intro.mp4', contentType: 'video/mp4', size: 5000 },
          5000,
        );

        expect(ticket).toMatchObject({
          protocol: 'put',
          method: 'PUT',
          expiresInSeconds: 300,
          headers: {},
        });
        expect(ticket.asset).toMatchObject({
          orgId,
          kind: 'video',
          source: 'library',
          filename: 'intro.mp4',
          size: 5000,
          status: 'pending',
          contentId: null,
          url: null,
          downloadUrl: null,
        });
        expect(ticket.asset).not.toHaveProperty('key');

        const confirmed = await call(sarah, 'POST', `/api/assets/${ticket.asset.id}/confirm`);
        expect(confirmed.statusCode).toBe(200);
        library = confirmed.json() as Asset;
        expect(library).toMatchObject({ id: ticket.asset.id, status: 'ready', size: 5000 });
        expect(library.url).toMatch(/^https:\/\/storage\.test\/get\/.*intro\.mp4$/);
        expect(library.downloadUrl).toBe(`${library.url}?as=intro.mp4`);
        expect((await call(sarah, 'GET', `/api/assets/${library.id}`)).json()).toEqual(library);
        expect((await call(sarah, 'GET', '/api/assets?kind=video&sort=-size')).json()).toEqual({
          rows: [library],
          total: 1,
          page: 1,
          pageSize: 20,
        });
        expect((await call(sarah, 'GET', '/api/assets?sort=key')).statusCode).toBe(400);
      });

      it('lets a member upload a file of their own on the same routes, and nothing else', async () => {
        const refused = await call(james, 'POST', '/api/assets', {
          filename: 'intro.mp4',
          contentType: 'video/mp4',
        });
        expect(refused.statusCode).toBe(403);
        const forItem = await call(james, 'POST', '/api/assets', {
          filename: 'me.png',
          contentType: 'image/png',
          source: 'member',
          contentId: 'crs_1',
        });
        expect(forItem.statusCode).toBe(400);

        const ticket = await upload(
          james,
          { filename: 'me.png', contentType: 'image/png', source: 'member' },
          150,
        );
        expect(ticket.asset).toMatchObject({ source: 'member', kind: 'image', status: 'pending' });
        const own = `/api/assets/${ticket.asset.id}`;
        expect((await call(james, 'GET', own)).json()).toEqual(ticket.asset);
        expect((await call(sarah, 'POST', `${own}/confirm`)).statusCode).toBe(403);

        const confirmed = await call(james, 'POST', `${own}/confirm`);
        expect(confirmed.statusCode).toBe(200);
        photo = confirmed.json() as Asset;
        expect(photo).toMatchObject({ status: 'ready', size: 150, downloadUrl: null });
        expect(photo.url).toMatch(/^https:\/\/storage\.test\/get\/.*me\.png$/);
        expect((await call(james, 'GET', own)).json()).toEqual(photo);
        expect((await call(sarah, 'GET', own)).json()).toEqual(photo);
        expect((await call(sarah, 'GET', '/api/assets?source=member')).json()).toMatchObject({
          total: 1,
          rows: [{ id: photo.id, url: photo.url }],
        });

        expect((await call(james, 'GET', '/api/assets')).statusCode).toBe(403);
        expect((await call(james, 'GET', `/api/assets/${library.id}`)).statusCode).toBe(404);
        expect((await call(james, 'POST', `/api/assets/${library.id}/confirm`)).statusCode).toBe(
          403,
        );
        expect((await call(james, 'DELETE', `/api/assets/${library.id}`)).statusCode).toBe(403);
      });

      it('no longer serves the member upload routes', async () => {
        const upload = { filename: 'me.png', contentType: 'image/png' };
        expect((await call(james, 'POST', '/api/member/uploads', upload)).statusCode).toBe(404);
        expect(
          (await call(james, 'POST', `/api/member/uploads/${photo.id}/finalize`)).statusCode,
        ).toBe(404);
        expect((await call(james, 'DELETE', `/api/member/uploads/${photo.id}`)).statusCode).toBe(
          404,
        );
      });

      it('answers a saved profile as the profile read, with the photo', async () => {
        const empty = await call(james, 'GET', '/api/member/profile');
        expect(empty.statusCode).toBe(200);
        expect(empty.json()).toEqual({
          userId: expect.stringMatching(/^usr_/),
          displayName: null,
          headline: null,
          bio: null,
          imageAssetId: null,
          imageUrl: null,
          extra: {},
          createdAt: null,
          updatedAt: null,
        });

        const saved = await call(james, 'PATCH', '/api/member/profile', {
          displayName: 'James',
          imageAssetId: photo.id,
          extra: { pronouns: 'he/him' },
        });
        expect(saved.statusCode).toBe(200);
        expect(saved.json()).toMatchObject({
          displayName: 'James',
          headline: null,
          imageAssetId: photo.id,
          imageUrl: expect.stringMatching(new RegExp(`^https://cdn\\.test/.*${photo.id}$`)),
          extra: { pronouns: 'he/him' },
          createdAt: expect.any(String),
          updatedAt: expect.any(String),
        });
        expect((await call(james, 'GET', '/api/member/profile')).json()).toEqual(saved.json());
        expect(
          (await call(sarah, 'PATCH', '/api/member/profile', { imageAssetId: photo.id }))
            .statusCode,
        ).toBe(404);
        expect((await call(sarah, 'GET', '/api/member/profile')).json()).toMatchObject({
          displayName: null,
          imageUrl: null,
        });
      });

      it('deletes an upload for its uploader, and a library file for a team member', async () => {
        const refused = await call(james, 'DELETE', `/api/assets/${photo.id}`);
        expect(refused.statusCode).toBe(409);
        expect(refused.json()).toEqual({
          error: 'conflict',
          message: 'This file is still in use',
        });
        const uses = await call(james, 'GET', `/api/assets/${photo.id}/uses`);
        expect(uses.statusCode).toBe(200);
        expect(uses.json()).toEqual([]);
        expect((await call(sarah, 'GET', `/api/assets/${photo.id}/uses`)).json()).toEqual(
          uses.json(),
        );
        expect((await call(james, 'GET', `/api/assets/${library.id}/uses`)).statusCode).toBe(404);
        expect((await call(sarah, 'GET', `/api/assets/${library.id}/uses`)).json()).toEqual([]);
        const spare = await upload(
          james,
          { filename: 'notes.pdf', contentType: 'application/pdf', source: 'member' },
          90,
        );
        expect((await call(james, 'DELETE', `/api/assets/${spare.asset.id}`)).statusCode).toBe(204);
        expect((await call(james, 'GET', `/api/assets/${spare.asset.id}`)).statusCode).toBe(404);
        expect((await call(sarah, 'DELETE', `/api/assets/${library.id}`)).statusCode).toBe(204);
        expect((await call(sarah, 'GET', `/api/assets/${library.id}`)).statusCode).toBe(404);
      });
    });

    describe('devices', () => {
      it('answers a registered device in the shape the device list returns', async () => {
        const registered = await call(james, 'POST', '/api/member/devices', {
          provider: 'fcm',
          token: `fcm-${tag}`,
          appId: 'com.acme.app',
        });

        expect(registered.statusCode).toBe(200);
        expect(registered.json()).toEqual({
          id: expect.stringMatching(/^dev_/),
          provider: 'fcm',
          token: `fcm-${tag}`,
          p256dh: null,
          auth: null,
          appId: 'com.acme.app',
          environment: null,
          lastSeenAt: expect.any(String),
        });
        expect((await call(james, 'GET', '/api/member/devices')).json()).toEqual([
          registered.json(),
        ]);
        expect((await call(sarah, 'GET', '/api/member/devices')).json()).toEqual([]);
        const unconfigured = await call(james, 'POST', '/api/member/devices', {
          provider: 'apns',
          token: 'apns-token',
        });
        expect(unconfigured.statusCode).toBe(422);
      });
    });

    it('no longer serves the default notification categories', async () => {
      const res = await call(sarah, 'GET', '/api/notification-categories/defaults?scope=org');

      expect(res.statusCode).toBe(404);
    });
  },
);
