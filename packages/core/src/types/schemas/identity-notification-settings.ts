import { z } from 'zod';
import { digestScheduleSchema } from './content.js';
import { notificationCategoryKeySchema, notificationChannelKeySchema } from './notifications.js';
import { idSchema } from './shared.js';

export const channelSourceSchema = z.enum([
  'locked',
  'space',
  'community',
  'spaceDefault',
  'default',
]);

export const notificationSettingChannelSchema = z
  .object({
    channel: notificationChannelKeySchema.describe(
      'The channel: `inApp`, `email`, `push`, or one a deployment adds',
    ),
    enabled: z.boolean().describe('Whether you are told on this channel'),
    default: z
      .boolean()
      .describe(
        'What the channel would be without your own setting at this level: what `enabled: null` gives',
      ),
    source: channelSourceSchema.describe(
      'Why the channel is on or off: locked by the category, your setting for the space, your setting for the whole community (or the org), the default for the space, or the category default',
    ),
    locked: z
      .boolean()
      .describe('True when the category fixes the channel and no one can change it'),
  })
  .strict();
export type NotificationSettingChannel = z.infer<typeof notificationSettingChannelSchema>;

export const notificationSettingsCategorySchema = z
  .object({
    key: notificationCategoryKeySchema,
    perSpace: z.boolean().describe('True when the category can be set per space'),
    channels: z
      .array(notificationSettingChannelSchema)
      .describe('Each channel the category offers on this deployment, in channel order'),
    spaces: z
      .array(
        z
          .object({
            spaceId: idSchema,
            name: z.string(),
            channels: z.array(notificationSettingChannelSchema),
          })
          .strict(),
      )
      .nullable()
      .describe(
        'For a per-space category, every space of the community you can open, in space order, with its channels. Null for a category that is not per space',
      ),
  })
  .strict();
export type NotificationSettingsCategory = z.infer<typeof notificationSettingsCategorySchema>;

export const notificationSettingsSchema = z
  .object({
    categories: z
      .array(notificationSettingsCategorySchema)
      .describe('Each category of the list in use that can apply to you, in list order'),
  })
  .strict();
export type NotificationSettings = z.infer<typeof notificationSettingsSchema>;

export const communityNotificationSettingsSchema = notificationSettingsSchema
  .extend({
    communityId: idSchema,
    digest: digestScheduleSchema
      .nullable()
      .describe("The community's digest schedule. Null when it sends no digest"),
  })
  .strict();
export type CommunityNotificationSettings = z.infer<typeof communityNotificationSettingsSchema>;
