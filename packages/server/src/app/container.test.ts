import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { createDb, schema } from '@headless-lms/adapter-db';
import { InlineAutomationEngine } from '@headless-lms/adapter-defaults/workflows';
import type {
  JsonValue,
  ObjectStorage,
  ScheduledJob,
  VideoHost,
  VideoStatus,
} from '@headless-lms/core/shared/ports';
import {
  buildContainer,
  type AdapterOverrides,
  type Config,
  type Container,
  LOGGING_DEFAULTS,
  OUTBOX_DEFAULTS,
  resolveLoggingConfig,
  resolveOutboxConfig,
} from './container.js';

describe('resolveOutboxConfig', () => {
  it('returns the spec defaults when no config is given', () => {
    expect(resolveOutboxConfig()).toEqual({
      enabled: true,
      pollIntervalMs: 1000,
      batchSize: 100,
      concurrency: 16,
    });
    expect(resolveOutboxConfig()).toEqual(OUTBOX_DEFAULTS);
  });

  it('merges partial overrides over the defaults', () => {
    const resolved = resolveOutboxConfig({ enabled: false, batchSize: 5 });
    expect(resolved.enabled).toBe(false);
    expect(resolved.batchSize).toBe(5);
    expect(resolved.pollIntervalMs).toBe(1000);
  });

  it('ignores explicit undefined values (defaults win)', () => {
    expect(resolveOutboxConfig({ pollIntervalMs: undefined }).pollIntervalMs).toBe(1000);
  });
});

describe('resolveLoggingConfig', () => {
  it('defaults to info', () => {
    expect(resolveLoggingConfig()).toEqual({ level: 'info' });
    expect(resolveLoggingConfig()).toEqual(LOGGING_DEFAULTS);
  });

  it('takes an explicit level', () => {
    expect(resolveLoggingConfig({ level: 'debug' }).level).toBe('debug');
  });

  it('ignores explicit undefined (default wins)', () => {
    expect(resolveLoggingConfig({ level: undefined }).level).toBe('info');
  });
});

const url = process.env.TEST_DATABASE_URL;

const config: Config = {
  databaseUrl: url ?? 'postgres://localhost:1/none',
  authBaseURL: 'https://api.platform.test',
  authSecret: 'a'.repeat(32),
  trustedOrigins: ['https://admin.platform.test'],
  credentialStoreKey: Buffer.alloc(32, 1).toString('base64'),
  adminAppUrl: 'https://admin.platform.test',
  deliveryExpirySeconds: 3600,
  memberImageMaxBytes: 1_000_000,
  memberFileMaxBytes: 1_000_000,
  logging: { level: 'error' },
  outbox: { enabled: false },
};

const storage = {
  uploadExpirySeconds: 300,
  presignUpload: async ({ key }: { key: string }) => ({
    url: `https://storage.test/put/${key}`,
    method: 'PUT',
    key,
    expiresInSeconds: 300,
    headers: {},
  }),
  presignDownload: async ({ key }: { key: string }) => `https://storage.test/get/${key}`,
  stat: async (key: string) => ({ key, size: 5000, contentType: 'video/mp4' }),
} as unknown as ObjectStorage;

function fakeHost(id: string, check?: () => Promise<void>): VideoHost {
  const status = async (): Promise<VideoStatus> => ({ state: 'ready', durationSeconds: 780 });
  return {
    id,
    createUpload: async ({ assetId }) => ({
      key: `${id}-${assetId}`,
      upload: {
        protocol: 'chunked-put',
        url: `https://${id}.test/upload/${assetId}`,
        chunkSize: 1024,
        expiresInSeconds: 3600,
      },
    }),
    uploaded: status,
    status,
    playback: async (key) => ({ url: `https://${id}.test/${key}.m3u8`, delivery: 'hls' }),
    remove: async () => {},
    ...(check && { check }),
  };
}

describe('the video host slots', () => {
  it('two hosts with one id fail the build', async () => {
    const twice = 'two video hosts share the id';
    await expect(
      buildContainer(config, {
        adapters: { storage, video: fakeHost('mux'), videoHosts: [fakeHost('mux')] },
      }),
    ).rejects.toThrow(`${twice} "mux"`);
    await expect(
      buildContainer(config, { adapters: { storage, videoHosts: [fakeHost('storage')] } }),
    ).rejects.toThrow(`${twice} "storage"`);
  });
});

describe.skipIf(!url)('the wired video hosts, on Postgres', () => {
  const db = createDb(url!);
  const tag = Math.random().toString(36).slice(2, 10);
  let userId = '';
  let orgId = '';
  let courses = 0;

  beforeAll(async () => {
    const [user] = await db
      .insert(schema.users)
      .values({ email: `video-hosts-${tag}@example.com` })
      .returning();
    userId = user!.id;
    const [org] = await db
      .insert(schema.organizations)
      .values({ name: 'Acme', slug: `video-hosts-${tag}`, createdBy: userId })
      .returning();
    orgId = org!.id;
  });

  afterAll(async () => {
    await db.$client.query('delete from organizations where id = $1', [orgId]);
    await db.$client.query('delete from users where id = $1', [userId]);
    await db.$client.end();
  });

  async function register(container: Container, asFile = false) {
    const actor = container.organizations.systemActor(orgId);
    const course = await container.content.createCourse({ title: `Spanish ${++courses}` }, actor);
    return container.assets.requestUpload(
      {
        filename: 'intro.mp4',
        contentType: 'video/mp4',
        size: 5000,
        contentId: course.id,
        asFile,
      },
      actor,
    );
  }

  const build = (adapters: AdapterOverrides) => buildContainer(config, { adapters });

  it('the storage host is wired when no video host is given', async () => {
    const container = await build({ storage });

    const ticket = await register(container);

    expect(ticket.asset.host).toBe('storage');
    expect(ticket.uploadUrl).toBe(`https://storage.test/put/${ticket.asset.key}`);
  });

  it('the video slot is the active host', async () => {
    const container = await build({
      storage,
      video: fakeHost('cloudflare'),
      videoHosts: [fakeHost('mux')],
    });

    expect((await register(container)).asset.host).toBe('cloudflare');
    expect((await register(container, true)).asset.host).toBe('storage');
  });

  it('hosts in videoHosts stay readable', async () => {
    const before = await build({ storage, video: fakeHost('mux') });
    const actor = before.organizations.systemActor(orgId);
    const { asset } = await register(before);
    expect((await before.assets.confirm(asset.id, actor)).status).toBe('ready');

    const after = await build({
      storage,
      video: fakeHost('cloudflare'),
      videoHosts: [fakeHost('mux')],
    });

    expect(await after.queries.assets.getAsset(asset.id, actor)).toMatchObject({
      host: 'mux',
      delivery: 'hls',
      url: `https://mux.test/mux-${asset.id}.m3u8`,
    });
    expect((await register(after)).asset.host).toBe('cloudflare');
  });

  it('without a storage adapter a video host still takes videos and the storage host fails on use', async () => {
    const container = await build({ video: fakeHost('cloudflare') });

    await container.assets.auditVideoHosts();
    expect((await register(container)).asset.host).toBe('cloudflare');
    await expect(register(container, true)).rejects.toThrow(
      'The video host did not take the upload',
    );
  });

  it('deleting an organization removes its videos at their hosts by a job', async () => {
    const scheduled: { job: string; payload: JsonValue }[] = [];
    let handlers: ScheduledJob[] = [];
    class RecordingEngine extends InlineAutomationEngine {
      override registerJobs(jobs: ScheduledJob[]): void {
        handlers = jobs;
      }
      override async at(job: string, _runAt: Date, _key: string, payload: JsonValue) {
        scheduled.push({ job, payload });
      }
    }
    const removed: string[] = [];
    const remove = (host: string) => async (key: string) => {
      removed.push(`${host} ${key}`);
    };
    const container = await build({
      storage: { ...storage, remove: remove('storage') },
      video: { ...fakeHost('mux'), remove: remove('mux') },
      workflows: new RecordingEngine(),
    });
    const [org] = await db
      .insert(schema.organizations)
      .values({ name: 'Closing', slug: `closing-${tag}`, createdBy: userId })
      .returning();
    const actor = container.organizations.systemActor(org!.id);
    const lesson = { filename: 'intro.mp4', contentType: 'video/mp4', size: 5000 };
    const hosted = await container.assets.requestUpload(lesson, actor);
    const file = await container.assets.requestUpload({ ...lesson, asFile: true }, actor);

    await container.organizations.deleteOrganization(org!.id);

    expect(removed).toEqual([]);
    expect(scheduled.map(({ job }) => job)).toEqual(['assets.videos.remove']);
    const [{ job, payload }] = scheduled as [{ job: string; payload: JsonValue }];
    await handlers
      .find((handler) => handler.job === job)!
      .run(payload, { id: 'f', startedAt: new Date() });
    expect(removed.sort()).toEqual([`mux ${hosted.asset.key}`, `storage ${file.asset.key}`]);
  });

  it('a wired host that fails its check fails the audit, active or not', async () => {
    const refused = async () => {
      throw new Error('the credentials may not list jobs');
    };

    for (const adapters of [
      { storage, video: fakeHost('mediaconvert', refused) },
      { storage, videoHosts: [fakeHost('mediaconvert', refused)] },
    ]) {
      const container = await build(adapters);
      await expect(container.assets.auditVideoHosts()).rejects.toThrow(
        'the credentials may not list jobs',
      );
    }
  });
});
