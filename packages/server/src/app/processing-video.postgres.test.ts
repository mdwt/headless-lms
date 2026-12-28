import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { ObjectStorage, VideoHost, VideoStatus } from '@headless-lms/core/shared/ports';
import { buildServer } from '../http/server.js';
import type { ServerConfig } from '../http/config.js';
import { buildContainer, type Config, type Container } from './container.js';

const url = process.env.TEST_DATABASE_URL;

const tag = Math.random().toString(36).slice(2, 10);
const API = 'https://api.platform.test';
const ADMIN = 'https://admin.platform.test';
const HOSTS = ['cloudflare', 'mux', 'bunny', 'mediaconvert'] as const;

const storage: ObjectStorage = {
  uploadExpirySeconds: 300,
  presignUpload: async ({ key }) => ({
    url: `https://storage.test/put/${key}`,
    method: 'PUT',
    key,
    expiresInSeconds: 300,
    headers: {},
  }),
  presignDownload: async ({ key }) => `https://storage.test/get/${key}`,
  stat: async (key) => ({ key, size: 10, contentType: 'application/pdf' }),
  readStart: async () => new Uint8Array(),
  list: async () => [],
  copy: async () => {},
  publish: async () => {},
  publicUrl: (key) => `https://cdn.test/${key}`,
  remove: async () => {},
};

function encodingHost(id: string) {
  const answers = new Map<string, VideoStatus>();
  const signed: string[] = [];
  const answer = async ({ key }: { key: string }): Promise<VideoStatus> =>
    answers.get(key) ?? { state: 'awaiting-upload' };
  const host: VideoHost = {
    id,
    createUpload: async ({ assetId }) => ({
      key: `${id}-${assetId}`,
      upload: {
        protocol: 'put',
        url: `https://${id}.test/${assetId}`,
        headers: {},
        expiresInSeconds: 300,
      },
    }),
    uploaded: answer,
    status: answer,
    playback: async (key) => {
      signed.push(key);
      return { url: `https://${id}.test/${key}.m3u8?token=signed`, delivery: 'hls' };
    },
    remove: async () => {},
  };
  return { host, answers, signed };
}

type Read = {
  id: string;
  files: { assetId: string; status: string; url: string | null; delivery: string | null }[];
};

describe.skipIf(!url)('a video that is processing when its lesson is saved', () => {
  const videos = Object.fromEntries(HOSTS.map((id) => [id, encodingHost(id)]));
  const apps = new Map<string, { container: Container; app: FastifyInstance }>();
  let cookie = '';
  let orgId = '';
  let courseId = '';
  let moduleId = '';

  async function open(active: string) {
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
        storage,
        video: videos[active]!.host,
        videoHosts: HOSTS.filter((id) => id !== active).map((id) => videos[id]!.host),
        push: {},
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
    const app = await buildServer(server, container);
    await app.ready();
    apps.set(active, { container, app });
  }

  async function call(
    host: string,
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
  ) {
    const res = await apps.get(host)!.app.inject({
      method,
      url: path,
      headers: { origin: ADMIN, ...(cookie && { cookie }) },
      ...(body !== undefined && { payload: body as object }),
    });
    const set = [res.headers['set-cookie'] ?? []].flat();
    if (set.length > 0) {
      const kept = new Map(
        cookie.split('; ').flatMap((pair) => (pair ? [[pair.split('=')[0]!, pair]] : [])) as [
          string,
          string,
        ][],
      );
      for (const line of set) {
        const pair = line.split(';')[0]!;
        kept.set(pair.split('=')[0]!, pair);
      }
      cookie = [...kept.values()].join('; ');
    }
    return res;
  }

  async function upload(host: string, answer?: VideoStatus) {
    const res = await call(host, 'POST', '/api/assets', {
      filename: 'lesson.mp4',
      contentType: 'video/mp4',
      size: 5000,
      contentId: courseId,
    });
    expect(res.statusCode).toBe(201);
    const { id } = (res.json() as { asset: { id: string } }).asset;
    if (answer) {
      videos[host]!.answers.set(`${host}-${id}`, answer);
    }
    const confirmed = await call(host, 'POST', `/api/assets/${id}/confirm`);
    expect(confirmed.statusCode).toBe(200);
    return { id, status: (confirmed.json() as { status: string }).status };
  }

  async function saveLesson(host: string, title: string, assetIds: string[]) {
    const res = await call(host, 'POST', `/api/modules/${moduleId}/activities`, {
      settings: { title, published: true },
      assetIds,
    });
    return res;
  }

  async function lessonNamed(host: string, title: string): Promise<Read> {
    const res = await call(host, 'GET', `/api/courses/${courseId}/activities`);
    expect(res.statusCode).toBe(200);
    const found = (res.json() as (Read & { settings: { title: string } })[]).find(
      ({ settings }) => settings.title === title,
    );
    return found!;
  }

  async function settle(host: string, id: string, answer: VideoStatus) {
    videos[host]!.answers.set(`${host}-${id}`, answer);
    await apps.get(host)!.container.assets.refreshVideo(orgId, id);
  }

  beforeAll(async () => {
    for (const host of HOSTS) {
      await open(host);
    }
    const [first] = HOSTS;
    const signedUp = await call(first, 'POST', '/api/auth/sign-up/email', {
      email: `sarah-${tag}@example.com`,
      password: 'correct horse battery',
      name: 'Sarah Lee',
    });
    expect(signedUp.statusCode).toBe(200);
    const acme = await call(first, 'POST', '/api/organizations', {
      name: 'Acme',
      slug: `acme-${tag}`,
    });
    expect(acme.statusCode).toBe(201);
    orgId = (acme.json() as { id: string }).id;
    await call(first, 'GET', '/api/auth/get-session?disableCookieCache=true');
    const course = await call(first, 'POST', '/api/courses', { title: 'Spanish basics' });
    expect(course.statusCode).toBe(201);
    courseId = (course.json() as { id: string }).id;
    const modules = await call(first, 'POST', `/api/courses/${courseId}/modules`, {
      title: 'Week 1',
    });
    moduleId = (modules.json() as { id: string }[])[0]!.id;
  });

  afterAll(async () => {
    await Promise.all([...apps.values()].map(({ app }) => app.close()));
  });

  it.each(HOSTS)('plays on %s once it is ready, with no second save', async (host) => {
    const { id, status } = await upload(host, { state: 'processing', percent: 10 });
    expect(status).toBe('processing');

    const title = `Greetings on ${host}`;
    expect((await saveLesson(host, title, [id])).statusCode).toBe(200);

    const waiting = await lessonNamed(host, title);
    expect(waiting.files).toEqual([
      expect.objectContaining({ assetId: id, status: 'processing', url: null, delivery: null }),
    ]);
    expect(videos[host]!.signed).toEqual([]);

    await settle(host, id, { state: 'ready', durationSeconds: 90 });

    const ready = await call(host, 'GET', `/api/activities/${waiting.id}`);
    expect((ready.json() as Read).files).toEqual([
      expect.objectContaining({
        assetId: id,
        status: 'ready',
        url: `https://${host}.test/${host}-${id}.m3u8?token=signed`,
        delivery: 'hls',
      }),
    ]);
  });

  it.each(HOSTS)('shows a video that fails on %s without a link, and saves again', async (host) => {
    const { id } = await upload(host, { state: 'processing' });
    const title = `Numbers on ${host}`;
    expect((await saveLesson(host, title, [id])).statusCode).toBe(200);
    const lesson = await lessonNamed(host, title);

    await settle(host, id, { state: 'failed', stage: 'processing', reason: 'bad input' });

    const failed = { assetId: id, status: 'failed', url: null, delivery: null };
    expect((await lessonNamed(host, title)).files).toEqual([expect.objectContaining(failed)]);
    const resaved = await call(host, 'PATCH', `/api/activities/${lesson.id}`, {
      settings: { title },
      assetIds: [id],
    });
    expect(resaved.statusCode).toBe(200);
    expect((await call(host, 'DELETE', `/api/assets/${id}`)).statusCode).toBe(409);
  });

  it.each(HOSTS)('refuses a video that has not arrived at %s or has failed', async (host) => {
    const waiting = await upload(host);
    expect(waiting.status).toBe('pending');
    const failed = await upload(host, { state: 'failed', stage: 'upload', reason: 'cut off' });
    expect(failed.status).toBe('failed');

    for (const { id } of [waiting, failed]) {
      const refused = await saveLesson(host, `Refused on ${host}`, [id]);
      expect(refused.statusCode).toBe(409);
      expect((refused.json() as { message: string }).message).toContain(`Not available: ${id}`);
    }
  });
});
