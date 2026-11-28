import { describe, expect, it } from 'vitest';
import { DevicesServiceImpl } from './devices.js';
import type { IdentityRepository } from './ports.js';
import { NotFoundError, ValidationError } from '../shared/errors.js';
import { actorWith } from '../organizations/index.js';
import type { DeviceView, PushConfig } from '../types/index.js';

const DAY = 24 * 60 * 60 * 1000;

const PUSH: PushConfig = {
  apns: { teamId: 'T', keyId: 'K', key: 'p8', bundleIds: ['com.spanishin90days.app'] },
  fcm: { serviceAccount: { project_id: 'spanish' } },
  webpush: { publicKey: 'BPub', privateKey: 'priv', subject: 'mailto:ops@example.com' },
};

function harness(push: PushConfig = PUSH) {
  const rows: (DeviceView & { userId: string; createdAt: Date })[] = [];
  let next = 1;
  const pages: unknown[][] = [];
  const repo: Pick<
    IdentityRepository,
    | 'upsertDevice'
    | 'findDevices'
    | 'findDevicePage'
    | 'findUsersWithDevices'
    | 'deleteOwnDevice'
    | 'deleteDevices'
  > = {
    upsertDevice: async (_orgId, device, at) => {
      const existing = rows.find(
        (row) => row.provider === device.provider && row.token === device.token,
      );
      if (existing) {
        Object.assign(existing, { ...device, lastSeenAt: at });
        return existing;
      }
      const row = { id: `dev_${next++}`, ...device, createdAt: at, lastSeenAt: at };
      rows.push(row);
      return row;
    },
    findDevices: async (_orgId, userId, since) =>
      rows.filter((row) => row.userId === userId && (since === null || row.lastSeenAt >= since)),
    findDevicePage: async (orgId, userId, query) => {
      pages.push([orgId, userId, query]);
      const mine = rows.filter((row) => row.userId === userId);
      return { rows: mine, total: mine.length, page: query.page, pageSize: query.pageSize };
    },
    findUsersWithDevices: async (_orgId, userIds, since) => [
      ...new Set(
        rows
          .filter((row) => userIds.includes(row.userId) && row.lastSeenAt >= since)
          .map((row) => row.userId),
      ),
    ],
    deleteOwnDevice: async (_orgId, userId, deviceId) => {
      const index = rows.findIndex((row) => row.userId === userId && row.id === deviceId);
      if (index < 0) {
        return false;
      }
      rows.splice(index, 1);
      return true;
    },
    deleteDevices: async (_orgId, deviceIds) => {
      for (const id of deviceIds) {
        const index = rows.findIndex((row) => row.id === id);
        if (index >= 0) {
          rows.splice(index, 1);
        }
      }
    },
  };
  return { service: new DevicesServiceImpl({ repo, push }), rows, pages };
}

const FIRST = { page: 1, pageSize: 20 };
const sarah = { ...actorWith({ id: 'ou_sarah', orgId: 'org_1' }), userId: 'usr_sarah' };
const james = { ...actorWith({ id: 'ou_james', orgId: 'org_1' }), userId: 'usr_james' };
const iphone = {
  provider: 'apns' as const,
  token: 'apns-token-1',
  appId: 'com.spanishin90days.app',
  environment: 'production' as const,
};

describe('devices', () => {
  it('registers a device and answers it without the person or times', async () => {
    const { service } = harness();
    await expect(service.register(iphone, sarah)).resolves.toEqual({
      id: 'dev_1',
      provider: 'apns',
      token: 'apns-token-1',
      p256dh: null,
      auth: null,
      appId: 'com.spanishin90days.app',
      environment: 'production',
    });
  });

  it('refreshes a known token instead of adding a device', async () => {
    const { service, rows } = harness();
    await service.register(iphone, sarah);
    const firstSeen = rows[0]!.lastSeenAt;
    await new Promise((resolve) => setTimeout(resolve, 5));
    const again = await service.register(iphone, sarah);
    expect(again.id).toBe('dev_1');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.lastSeenAt.getTime()).toBeGreaterThan(firstSeen.getTime());
  });

  it('moves a token registered by another person to the caller', async () => {
    const { service } = harness();
    await service.register(iphone, sarah);
    await service.register(iphone, james);
    await expect(service.list(FIRST, sarah)).resolves.toMatchObject({ rows: [], total: 0 });
    await expect(service.list(FIRST, james)).resolves.toMatchObject({
      rows: [{ id: 'dev_1' }],
      total: 1,
    });
  });

  it("pages the caller's own devices in the database, with the sort asked for", async () => {
    const { service, pages } = harness();
    await service.register(iphone, sarah);
    await service.list({ page: 2, pageSize: 5, sort: 'createdAt' }, sarah);
    expect(pages).toEqual([['org_1', 'usr_sarah', { page: 2, pageSize: 5, sort: 'createdAt' }]]);
  });

  it('stores web push keys with a browser subscription', async () => {
    const { service } = harness();
    const device = await service.register(
      {
        provider: 'webpush',
        token: 'https://push.example.com/sub/1',
        keys: { p256dh: 'p', auth: 'a' },
      },
      sarah,
    );
    expect(device).toMatchObject({ provider: 'webpush', p256dh: 'p', auth: 'a', appId: null });
  });

  it.each([
    [
      { ...iphone, appId: 'com.other.app' },
      { path: 'appId', message: 'must be one of the configured iOS bundle ids' },
    ],
    [
      { provider: 'apns' as const, token: 't' },
      { path: 'appId', message: 'must be one of the configured iOS bundle ids' },
    ],
    [
      { provider: 'webpush' as const, token: 't' },
      { path: 'keys', message: 'a webpush device needs its p256dh and auth keys' },
    ],
    [
      { provider: 'fcm' as const, token: 't', keys: { p256dh: 'p', auth: 'a' } },
      { path: 'keys', message: 'apply to webpush devices only' },
    ],
    [
      { provider: 'fcm' as const, token: 't', environment: 'sandbox' as const },
      { path: 'environment', message: 'applies to apns devices only' },
    ],
  ])('refuses %o with 422, naming the field', async (input, problem) => {
    const { service, rows } = harness();
    await expect(service.register(input, sarah)).rejects.toThrow(
      `${problem.path}: ${problem.message}`,
    );
    await expect(service.register(input, sarah)).rejects.toMatchObject({
      problems: [problem],
    });
    await expect(service.register(input, sarah)).rejects.toBeInstanceOf(ValidationError);
    expect(rows).toEqual([]);
  });

  it('refuses every provider when none is configured, and serves no VAPID key', async () => {
    const { service } = harness({});
    for (const provider of ['apns', 'fcm', 'webpush'] as const) {
      await expect(service.register({ provider, token: 't' }, sarah)).rejects.toThrow(
        `push through ${provider} is not configured`,
      );
    }
    expect(service.pushConfig()).toEqual({ vapidPublicKey: null });
    expect(harness().service.pushConfig()).toEqual({ vapidPublicKey: 'BPub' });
  });

  it('removes only the caller’s own device', async () => {
    const { service } = harness();
    const device = await service.register(iphone, sarah);
    await expect(service.remove(device.id, james)).rejects.toBeInstanceOf(NotFoundError);
    await service.remove(device.id, sarah);
    await expect(service.list(FIRST, sarah)).resolves.toMatchObject({ rows: [], total: 0 });
  });

  it('gives the push channel only the devices seen since the cutoff', async () => {
    const { service, rows } = harness();
    await service.register(iphone, sarah);
    await service.register({ provider: 'fcm', token: 'android-1' }, sarah);
    rows[0]!.lastSeenAt = new Date(Date.now() - 31 * DAY);
    const active = await service.activeDevices(
      'org_1',
      'usr_sarah',
      new Date(Date.now() - 30 * DAY),
    );
    expect(active.map((device) => device.token)).toEqual(['android-1']);
    expect(active[0]).not.toHaveProperty('lastSeenAt');
  });

  it('names, in one read, the people with a device seen since the cutoff', async () => {
    const { service, rows } = harness();
    await service.register(iphone, sarah);
    await service.register({ provider: 'fcm', token: 'android-1' }, james);
    await service.register({ provider: 'fcm', token: 'android-2' }, james);
    rows[0]!.lastSeenAt = new Date(Date.now() - 31 * DAY);
    const since = new Date(Date.now() - 30 * DAY);
    await expect(
      service.withActiveDevices('org_1', ['usr_sarah', 'usr_james', 'usr_emma'], since),
    ).resolves.toEqual(['usr_james']);
    await expect(service.withActiveDevices('org_1', [], since)).resolves.toEqual([]);
  });

  it('deletes the devices the provider reported dead', async () => {
    const { service, rows } = harness();
    await service.register(iphone, sarah);
    await service.register({ provider: 'fcm', token: 'android-1' }, sarah);
    await service.removeDead('org_1', ['dev_1']);
    await service.removeDead('org_1', []);
    expect(rows.map((row) => row.id)).toEqual(['dev_2']);
  });
});
