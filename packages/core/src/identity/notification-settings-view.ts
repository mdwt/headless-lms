import type {
  NotificationCategory,
  NotificationSettingChannel,
  NotificationSettingsCategory,
  StoredSetting,
} from '../types/index.js';
import type { ChannelRegistry, NotificationTypeRegistry } from '../shared/ports.js';
import { resolveChannels } from '../shared/notification-settings.js';
import {
  channelOrder,
  offeringConfigured,
  storedCategoryList,
} from '../shared/notification-categories.js';

export interface NotificationSettingsCatalog {
  types: Pick<NotificationTypeRegistry, 'defaults'>;
  channels: Pick<ChannelRegistry, 'list'>;
}

export interface NotificationSettingsInput {
  list: 'org' | 'community';
  storedCategories: unknown;
  settings: StoredSetting[];
  spaces: { spaceId: string; name: string }[];
  moderator: boolean;
}

function categoriesInUse(
  catalog: NotificationSettingsCatalog,
  list: 'org' | 'community',
  storedCategories: unknown,
): NotificationCategory[] {
  const stored = storedCategoryList(storedCategories);
  return stored
    ? offeringConfigured(stored, catalog.channels.list())
    : catalog.types.defaults(list);
}

function applies(category: NotificationCategory, moderator: boolean): boolean {
  return category.covers.some((cover) =>
    cover.reasons.some((reason) => reason !== 'moderator' || moderator),
  );
}

export function notificationSettingsCategories(
  catalog: NotificationSettingsCatalog,
  input: NotificationSettingsInput,
): NotificationSettingsCategory[] {
  const configured = channelOrder(catalog.channels.list());
  const { settings } = input;
  const channelsAt = (
    category: NotificationCategory,
    spaceId: string | null,
  ): NotificationSettingChannel[] => {
    const withoutLevel = settings.filter(
      (setting) => setting.category !== category.key || setting.spaceId !== spaceId,
    );
    const fallback = new Map(
      resolveChannels(category, withoutLevel, spaceId, configured).map((resolved) => [
        resolved.channel,
        resolved.enabled,
      ]),
    );
    return resolveChannels(category, settings, spaceId, configured).map((resolved) => ({
      channel: resolved.channel,
      enabled: resolved.enabled,
      default: fallback.get(resolved.channel) ?? resolved.enabled,
      source: resolved.source,
      locked: resolved.locked,
    }));
  };
  return categoriesInUse(catalog, input.list, input.storedCategories)
    .filter((category) => applies(category, input.moderator))
    .map((category) => {
      const perSpace = category.perSpace === true;
      return {
        key: category.key,
        perSpace,
        channels: channelsAt(category, null),
        spaces: perSpace
          ? input.spaces.map(({ spaceId, name }) => ({
              spaceId,
              name,
              channels: channelsAt(category, spaceId),
            }))
          : null,
      };
    });
}
