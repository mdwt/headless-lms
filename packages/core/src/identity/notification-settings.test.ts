import { describe, expect, it } from 'vitest';
import { NotificationSettingsServiceImpl } from './notification-settings.js';
import type { IdentityRepository, IdentityUnitOfWork, SettingKey } from './ports.js';
import { NotFoundError, ValidationError } from '../shared/errors.js';
import { actorWith } from '../organizations/index.js';
import type { NotificationCategory, StoredSetting } from '../types/index.js';

const on = { default: true, locked: false };

const COMMUNITY: NotificationCategory[] = [
  {
    key: 'about_you',
    covers: [{ type: 'post.removed', reasons: ['subject'] }],
    channels: { inApp: { default: true, locked: true }, email: on },
  },
  {
    key: 'mentions',
    covers: [{ type: 'mention', reasons: ['mentioned'] }],
    channels: { inApp: on, email: on, push: on },
  },
  {
    key: 'new_posts',
    perSpace: true,
    covers: [{ type: 'post.published', reasons: ['space_member'] }],
    channels: { inApp: on, push: on },
  },
];

const ORG: NotificationCategory[] = [
  {
    key: 'course_content',
    covers: [{ type: 'course.activity_added', reasons: ['course_member'] }],
    channels: { inApp: on, email: on },
  },
];

type Row = StoredSetting & { userId: string };

function sameKey(row: Row, key: SettingKey): boolean {
  return (
    row.communityId === key.communityId &&
    row.spaceId === key.spaceId &&
    row.category === key.category &&
    row.channel === key.channel
  );
}

function harness(options: { canOpen?: boolean; failAppend?: boolean } = {}) {
  const rows: Row[] = [];
  const events: { type: string; data: unknown; metadata?: unknown }[] = [];
  const orgUserOf: Record<string, string> = { usr_sarah: 'ou_sarah', usr_james: 'ou_james' };
  const repo: Pick<IdentityRepository, 'findSettings' | 'applySettings' | 'findSwitchedOn'> = {
    findSettings: async (_orgId, userIds, communityId, categories) =>
      rows.filter(
        (row) =>
          userIds.includes(row.userId) &&
          row.communityId === communityId &&
          (categories === null || categories.includes(row.category)),
      ),
    applySettings: async (_orgId, userId, upserts, deletes) => {
      for (const key of deletes) {
        const index = rows.findIndex((row) => row.userId === userId && sameKey(row, key));
        if (index >= 0) {
          rows.splice(index, 1);
        }
      }
      for (const upsert of upserts) {
        const existing = rows.find((row) => row.userId === userId && sameKey(row, upsert));
        if (existing) {
          existing.enabled = upsert.enabled;
        } else {
          rows.push({ ...upsert, userId });
        }
      }
    },
    findSwitchedOn: async (_orgId, communityId, category, spaceId) => [
      ...new Set(
        rows
          .filter(
            (row) =>
              row.enabled &&
              row.communityId === communityId &&
              row.category === category &&
              (row.spaceId === null || row.spaceId === spaceId),
          )
          .map((row) => row.userId),
      ),
    ],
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
              if (options.failAppend) {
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
  const service = new NotificationSettingsServiceImpl({
    repo,
    uow,
    categories: {
      communityList: async () => COMMUNITY,
      orgList: async () => ORG,
    },
    access: { canOpen: async () => options.canOpen ?? true },
    orgUsers: {
      getOrgUsersByUserIds: async (_orgId, userIds) =>
        userIds.map((userId) => ({ id: orgUserOf[userId]!, userId })),
    },
    channels: { list: () => ['inApp', 'email', 'push'] },
  });
  return { service, rows, events };
}

const sarah = { ...actorWith({ id: 'ou_sarah', orgId: 'org_1' }), userId: 'usr_sarah' };
const james = { ...actorWith({ id: 'ou_james', orgId: 'org_1' }), userId: 'usr_james' };
const cohort = { communityId: 'cmy_1' };

describe('notification settings', () => {
  it('stores one row per explicit choice and reads them back per community', async () => {
    const { service } = harness();
    await service.set(
      cohort,
      [
        { category: 'mentions', channel: 'email', enabled: false },
        { category: 'new_posts', spaceId: 'spc_1', channel: 'push', enabled: true },
      ],
      sarah,
    );
    await expect(service.get('org_1', 'usr_sarah', cohort)).resolves.toEqual([
      {
        communityId: 'cmy_1',
        spaceId: null,
        category: 'mentions',
        channel: 'email',
        enabled: false,
      },
      {
        communityId: 'cmy_1',
        spaceId: 'spc_1',
        category: 'new_posts',
        channel: 'push',
        enabled: true,
      },
    ]);
    await expect(service.get('org_1', 'usr_sarah', { communityId: 'cmy_2' })).resolves.toEqual([]);
    await expect(service.get('org_1', 'usr_sarah', 'org')).resolves.toEqual([]);
  });

  it('changes a stored value in place and deletes it on enabled null', async () => {
    const { service, rows } = harness();
    await service.set(cohort, [{ category: 'mentions', channel: 'email', enabled: false }], sarah);
    await service.set(cohort, [{ category: 'mentions', channel: 'email', enabled: true }], sarah);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.enabled).toBe(true);
    await service.set(cohort, [{ category: 'mentions', channel: 'email', enabled: null }], sarah);
    expect(rows).toEqual([]);
  });

  it('keeps the last of two changes to one setting in a request', async () => {
    const { service, rows } = harness();
    await service.set(
      cohort,
      [
        { category: 'mentions', channel: 'push', enabled: false },
        { category: 'mentions', channel: 'push', enabled: true },
      ],
      sarah,
    );
    expect(rows.map((row) => row.enabled)).toEqual([true]);
  });

  it('stores org settings with no community, against the org list', async () => {
    const { service } = harness();
    await service.set(
      'org',
      [{ category: 'course_content', channel: 'email', enabled: true }],
      sarah,
    );
    await expect(service.get('org_1', 'usr_sarah', 'org')).resolves.toEqual([
      {
        communityId: null,
        spaceId: null,
        category: 'course_content',
        channel: 'email',
        enabled: true,
      },
    ]);
    await expect(
      service.set('org', [{ category: 'mentions', channel: 'email', enabled: true }], sarah),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('answers not found when the person cannot open the community', async () => {
    const { service, rows } = harness({ canOpen: false });
    await expect(
      service.set(cohort, [{ category: 'mentions', channel: 'email', enabled: false }], sarah),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(rows).toEqual([]);
  });

  it.each([
    [
      { category: 'likes', channel: 'email', enabled: false },
      { path: 'settings[1].category', message: 'there is no category likes' },
    ],
    [
      { category: 'new_posts', channel: 'email', enabled: true },
      { path: 'settings[1].channel', message: 'new_posts does not offer the channel email' },
    ],
    [
      { category: 'about_you', channel: 'inApp', enabled: false },
      { path: 'settings[1].channel', message: 'the channel inApp of about_you is locked' },
    ],
    [
      { category: 'mentions', spaceId: 'spc_1', channel: 'push', enabled: true },
      { path: 'settings[1].spaceId', message: 'mentions cannot be set per space' },
    ],
  ])('refuses %o with 422, naming the field', async (change, problem) => {
    const { service, rows } = harness();
    const attempt = service.set(
      cohort,
      [{ category: 'mentions', channel: 'email', enabled: false }, change],
      sarah,
    );
    await expect(attempt).rejects.toBeInstanceOf(ValidationError);
    await expect(attempt).rejects.toThrow(`${problem.path}: ${problem.message}`);
    await expect(attempt).rejects.toMatchObject({ problems: [problem] });
    expect(rows).toEqual([]);
  });

  it('refuses a channel the category offers that the deployment does not have', async () => {
    const configuredWithoutPush = new NotificationSettingsServiceImpl({
      repo: {
        findSettings: async () => [],
        findSwitchedOn: async () => [],
      },
      uow: {
        run: (fn) => fn({ identity: {} as IdentityRepository, outbox: { append: async () => {} } }),
      },
      categories: { communityList: async () => COMMUNITY, orgList: async () => ORG },
      access: { canOpen: async () => true },
      orgUsers: { getOrgUsersByUserIds: async () => [] },
      channels: { list: () => ['inApp', 'email'] },
    });
    await expect(
      configuredWithoutPush.set(
        cohort,
        [{ category: 'mentions', channel: 'push', enabled: true }],
        sarah,
      ),
    ).rejects.toThrow(/does not offer the channel push/);
  });

  it('reads many people at once, keyed by user id, for the categories asked', async () => {
    const { service } = harness();
    await service.set(
      cohort,
      [
        { category: 'mentions', channel: 'email', enabled: false },
        { category: 'new_posts', channel: 'push', enabled: true },
      ],
      sarah,
    );
    await service.set(
      cohort,
      [{ category: 'new_posts', spaceId: 'spc_1', channel: 'inApp', enabled: true }],
      james,
    );
    const many = await service.getMany('org_1', ['usr_sarah', 'usr_james', 'usr_emma'], cohort, [
      'new_posts',
    ]);
    expect(Object.keys(many).sort()).toEqual(['usr_emma', 'usr_james', 'usr_sarah']);
    expect(many.usr_sarah?.map((s) => s.category)).toEqual(['new_posts']);
    expect(many.usr_james?.map((s) => s.spaceId)).toEqual(['spc_1']);
    expect(many.usr_emma).toEqual([]);
    await expect(service.getMany('org_1', ['usr_sarah'], cohort, [])).resolves.toEqual({
      usr_sarah: [],
    });
  });

  it('lists who switched a category on for a space or for all spaces, as org-user ids', async () => {
    const { service } = harness();
    await service.set(cohort, [{ category: 'new_posts', channel: 'push', enabled: true }], sarah);
    await service.set(
      cohort,
      [
        { category: 'new_posts', spaceId: 'spc_1', channel: 'inApp', enabled: true },
        { category: 'new_posts', spaceId: 'spc_2', channel: 'inApp', enabled: false },
      ],
      james,
    );
    await expect(service.switchedOn('org_1', 'cmy_1', 'new_posts', 'spc_1')).resolves.toEqual([
      'ou_sarah',
      'ou_james',
    ]);
    await expect(service.switchedOn('org_1', 'cmy_1', 'new_posts', 'spc_2')).resolves.toEqual([
      'ou_sarah',
    ]);
    await expect(service.switchedOn('org_1', 'cmy_1', 'new_posts', null)).resolves.toEqual([
      'ou_sarah',
    ]);
  });

  it('emits identity.notification_settings.updated with the choices it stored', async () => {
    const { service, events } = harness();
    await service.set(
      cohort,
      [
        { category: 'mentions', channel: 'email', enabled: false },
        { category: 'new_posts', spaceId: 'spc_1', channel: 'push', enabled: null },
      ],
      sarah,
    );
    expect(events).toEqual([
      expect.objectContaining({
        type: 'identity.notification_settings.updated',
        orgId: 'org_1',
        data: {
          userId: 'usr_sarah',
          communityId: 'cmy_1',
          changes: [
            { category: 'mentions', channel: 'email', spaceId: null, enabled: false },
            { category: 'new_posts', channel: 'push', spaceId: 'spc_1', enabled: null },
          ],
        },
        metadata: { actorId: 'ou_sarah' },
      }),
    ]);
  });

  it('keeps the settings as they were when the event cannot be saved', async () => {
    const { service, rows, events } = harness({ failAppend: true });
    rows.push({
      userId: 'usr_sarah',
      communityId: 'cmy_1',
      spaceId: null,
      category: 'mentions',
      channel: 'email',
      enabled: true,
    });
    await expect(
      service.set(cohort, [{ category: 'mentions', channel: 'email', enabled: false }], sarah),
    ).rejects.toThrow('outbox failed');
    expect(rows.map((row) => row.enabled)).toEqual([true]);
    expect(events).toEqual([]);
  });
});
