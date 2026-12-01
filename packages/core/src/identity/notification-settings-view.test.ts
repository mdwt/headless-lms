import { describe, expect, it } from 'vitest';
import type { NotificationCategory, StoredSetting } from '../types/index.js';
import { DEFAULT_COMMUNITY_CATEGORIES, DEFAULT_ORG_CATEGORIES } from '../automations/index.js';
import {
  notificationSettingsCategories,
  type NotificationSettingsCatalog,
  type NotificationSettingsInput,
} from './notification-settings-view.js';

const on = { default: true, locked: false };
const off = { default: false, locked: false };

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
    channels: { inApp: off, push: off },
    spaceDefaults: { spc_announcements: { inApp: true, push: true } },
  },
];

const ORG: NotificationCategory[] = [
  {
    key: 'access',
    covers: [{ type: 'access.granted', reasons: ['subject'] }],
    channels: { inApp: on, email: { default: true, locked: true } },
  },
];

const OPEN_SPACES = [
  { spaceId: 'spc_announcements', name: 'Announcements' },
  { spaceId: 'spc_practice', name: 'Practice' },
];

function catalogOf(configured: string[] = ['inApp', 'email', 'push']): NotificationSettingsCatalog {
  return {
    types: { defaults: (scope) => (scope === 'org' ? ORG : COMMUNITY) },
    channels: { list: () => configured },
  };
}

function inputOf(over: Partial<NotificationSettingsInput> = {}): NotificationSettingsInput {
  return {
    list: 'community',
    storedCategories: null,
    settings: [],
    spaces: OPEN_SPACES,
    moderator: false,
    ...over,
  };
}

function setting(over: Partial<StoredSetting>): StoredSetting {
  return {
    communityId: 'cmy_1',
    spaceId: null,
    category: 'mentions',
    channel: 'email',
    enabled: false,
    ...over,
  };
}

const keys = (categories: { key: string }[]) => categories.map((category) => category.key);

describe('notificationSettingsCategories', () => {
  it('resolves each offered channel with its source, and lists every open space of a per-space category', () => {
    const view = notificationSettingsCategories(
      catalogOf(),
      inputOf({
        settings: [
          setting({}),
          setting({
            category: 'new_posts',
            spaceId: 'spc_practice',
            channel: 'push',
            enabled: true,
          }),
          setting({ category: 'new_posts', channel: 'inApp', enabled: true }),
        ],
      }),
    );
    expect(view).toEqual([
      {
        key: 'about_you',
        perSpace: false,
        channels: [
          { channel: 'inApp', enabled: true, source: 'locked', locked: true, default: true },
          { channel: 'email', enabled: true, source: 'default', locked: false, default: true },
        ],
        spaces: null,
      },
      {
        key: 'mentions',
        perSpace: false,
        channels: [
          { channel: 'inApp', enabled: true, source: 'default', locked: false, default: true },
          { channel: 'email', enabled: false, source: 'community', locked: false, default: true },
          { channel: 'push', enabled: true, source: 'default', locked: false, default: true },
        ],
        spaces: null,
      },
      {
        key: 'new_posts',
        perSpace: true,
        channels: [
          { channel: 'inApp', enabled: true, source: 'community', locked: false, default: false },
          { channel: 'push', enabled: false, source: 'default', locked: false, default: false },
        ],
        spaces: [
          {
            spaceId: 'spc_announcements',
            name: 'Announcements',
            channels: [
              {
                channel: 'inApp',
                enabled: true,
                source: 'community',
                locked: false,
                default: true,
              },
              {
                channel: 'push',
                enabled: true,
                source: 'spaceDefault',
                locked: false,
                default: true,
              },
            ],
          },
          {
            spaceId: 'spc_practice',
            name: 'Practice',
            channels: [
              {
                channel: 'inApp',
                enabled: true,
                source: 'community',
                locked: false,
                default: true,
              },
              { channel: 'push', enabled: true, source: 'space', locked: false, default: false },
            ],
          },
        ],
      },
    ]);
  });

  it('gives a space setting the value the community setting or space default would give without it', () => {
    const view = notificationSettingsCategories(
      catalogOf(),
      inputOf({
        settings: [
          setting({ category: 'new_posts', channel: 'push', enabled: false }),
          setting({
            category: 'new_posts',
            spaceId: 'spc_announcements',
            channel: 'push',
            enabled: false,
          }),
          setting({
            category: 'new_posts',
            spaceId: 'spc_practice',
            channel: 'push',
            enabled: true,
          }),
        ],
      }),
    );
    const push = (spaceId: string) =>
      view
        .find((c) => c.key === 'new_posts')
        ?.spaces?.find((space) => space.spaceId === spaceId)
        ?.channels.find((c) => c.channel === 'push');
    expect(push('spc_announcements')).toMatchObject({ enabled: false, default: false });
    expect(push('spc_practice')).toMatchObject({ enabled: true, default: false });
  });

  it('omits a channel the deployment does not have', () => {
    const view = notificationSettingsCategories(catalogOf(['inApp']), inputOf());
    expect(view.map((c) => c.channels.map((r) => r.channel))).toEqual([
      ['inApp'],
      ['inApp'],
      ['inApp'],
    ]);
  });

  it('lists channels inApp, email, push, then the rest, whatever the registry order', () => {
    const view = notificationSettingsCategories(
      catalogOf(['inApp', 'sms', 'push', 'email']),
      inputOf(),
    );
    expect(view.map((c) => c.channels.map((r) => r.channel))).toEqual([
      ['inApp', 'email'],
      ['inApp', 'email', 'push'],
      ['inApp', 'push'],
    ]);
    expect(view[2]?.spaces?.[0]?.channels.map((r) => r.channel)).toEqual(['inApp', 'push']);
  });

  it('lists no spaces when the member can open none', () => {
    const view = notificationSettingsCategories(catalogOf(), inputOf({ spaces: [] }));
    expect(view.find((c) => c.key === 'new_posts')?.spaces).toEqual([]);
  });

  it('uses the stored list in place of the default, keeping only configured channels', () => {
    const stored: NotificationCategory[] = [
      {
        key: 'replies',
        covers: [{ type: 'post.replied', reasons: ['post_author'] }],
        channels: { sms: on, email: off },
      },
    ];
    const view = notificationSettingsCategories(catalogOf(), inputOf({ storedCategories: stored }));
    expect(view).toEqual([
      {
        key: 'replies',
        perSpace: false,
        channels: [
          { channel: 'email', enabled: false, source: 'default', locked: false, default: false },
        ],
        spaces: null,
      },
    ]);
  });

  it('serves the org categories against the org settings', () => {
    const view = notificationSettingsCategories(
      catalogOf(),
      inputOf({
        list: 'org',
        spaces: [],
        settings: [setting({ communityId: null, category: 'access', channel: 'inApp' })],
      }),
    );
    expect(view).toEqual([
      {
        key: 'access',
        perSpace: false,
        channels: [
          { channel: 'inApp', enabled: false, source: 'community', locked: false, default: true },
          { channel: 'email', enabled: true, source: 'locked', locked: true, default: true },
        ],
        spaces: null,
      },
    ]);
  });

  it('leaves the review category out for a member who moderates nothing', () => {
    const defaults: NotificationSettingsCatalog = {
      types: {
        defaults: (scope) =>
          scope === 'org' ? DEFAULT_ORG_CATEGORIES : DEFAULT_COMMUNITY_CATEGORIES,
      },
      channels: { list: () => ['inApp', 'email', 'push'] },
    };
    expect(keys(notificationSettingsCategories(defaults, inputOf()))).not.toContain('review');
    expect(keys(notificationSettingsCategories(defaults, inputOf({ list: 'org' })))).not.toContain(
      'review',
    );
    expect(keys(notificationSettingsCategories(defaults, inputOf({ list: 'org' })))).toContain(
      'about_you',
    );
    expect(keys(notificationSettingsCategories(defaults, inputOf({ moderator: true })))).toContain(
      'review',
    );
  });
});
