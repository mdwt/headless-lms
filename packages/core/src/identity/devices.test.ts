import { describe, expect, it } from 'vitest';
import { DevicesServiceImpl } from './devices.js';
import type { IdentityRepository, IdentityUnitOfWork } from './ports.js';
import { NotFoundError, ValidationError } from '../shared/errors.js';
import { actorWith } from '../organizations/index.js';
import type { DeviceView, PushConfig } from '../types/index.js';

const DAY = 24 * 60 * 60 * 1000;

const PUSH: PushConfig = {
  apns: { teamId: 'T', keyId: 'K', key: 'p8', bundleIds: ['com.spanishin90days.app'] },
  fcm: { serviceAccount: { project_id: 'spanish' } },
  webpush: { publicKey: 'BPub', privateKey: 'priv', subject: 'mailto:ops@example.com' },
};

function harness(push: PushConfig = PUSH, failAppend = false) {
  const events: { type: string; data: unknown }[] = [];
  const rows: (DeviceView & { userId: string; createdAt: Date })[] = [];
  let next = 1;
  const repo: Pick<
    IdentityRepository,
    'upsertDevice' | 'findDevices' | 'findUsersWithDevices' | 'deleteOwnDevice' | 'deleteDevices'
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
  const uow: IdentityUnitOfWork = {
    run: async (fn) => {
      const saved = rows.map((row) => ({ ...row }));
      const pending: typeof events = [];
      try {
        const result = await fn({
          identity: repo as IdentityRepository,
          outbox: {
            append: async (batch) => {
              if (failAppend) {
                throw new Error('outbox failed');
              }
              pending.push(...(batch as unknown as typeof events));
            },
          },
        });
        events.push(...pending);
        return result;
      } catch (err) {
        rows.splice(0, rows.length, ...saved);
        throw err;
      }
    },
  };
  return { service: new DevicesServiceImpl({ repo, uow, push }), rows, events };
}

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
    const { service, rows } = harness();
    await service.register(iphone, sarah);
    await service.register(iphone, james);
    expect(rows.map((row) => [row.id, row.userId])).toEqual([['dev_1', 'usr_james']]);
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
    const { service, rows } = harness();
    const device = await service.register(iphone, sarah);
    await expect(service.remove(device.id, james)).rejects.toBeInstanceOf(NotFoundError);
    await service.remove(device.id, sarah);
    expect(rows).toEqual([]);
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

  it('emits identity.device.registered without the token, and identity.devices.removed', async () => {
    const { service, events } = harness();
    const device = await service.register(iphone, sarah);
    await service.register({ provider: 'fcm', token: 'android-1' }, sarah);
    await service.remove(device.id, sarah);
    await service.removeDead('org_1', ['dev_2']);
    expect(events.map((event) => [event.type, event.data])).toEqual([
      [
        'identity.device.registered',
        {
          id: 'dev_1',
          userId: 'usr_sarah',
          provider: 'apns',
          appId: 'com.spanishin90days.app',
          environment: 'production',
        },
      ],
      [
        'identity.device.registered',
        { id: 'dev_2', userId: 'usr_sarah', provider: 'fcm', appId: null, environment: null },
      ],
      ['identity.devices.removed', { userId: 'usr_sarah', deviceIds: ['dev_1'] }],
      ['identity.devices.removed', { userId: null, deviceIds: ['dev_2'] }],
    ]);
  });

  it('rolls each device write back when its event cannot be saved', async () => {
    const ok = harness();
    const device = await ok.service.register(iphone, sarah);
    const { service, rows, events } = harness(PUSH, true);
    rows.push({ ...ok.rows[0]! });
    await expect(service.register({ provider: 'fcm', token: 'android-1' }, sarah)).rejects.toThrow(
      'outbox failed',
    );
    await expect(service.remove(device.id, sarah)).rejects.toThrow('outbox failed');
    await expect(service.removeDead('org_1', [device.id])).rejects.toThrow('outbox failed');
    expect(rows.map((row) => row.id)).toEqual([device.id]);
    expect(events).toEqual([]);
  });
});
