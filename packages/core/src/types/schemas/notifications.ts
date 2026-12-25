import { z } from 'zod';
import type { NotificationCategory, Reason, SubjectRef } from '../notifications.js';

export const reasonSchema = z.enum([
  'subject',
  'post_author',
  'comment_author',
  'message_author',
  'follower',
  'thread_participant',
  'mentioned',
  'participant',
  'space_member',
  'community_member',
  'course_member',
  'event_member',
  'moderator',
]) satisfies z.ZodType<Reason>;

export const notificationScopeSchema = z.enum(['org', 'community', 'space', 'chat']);

export const subjectTypeSchema = z.enum([
  'post',
  'comment',
  'chat',
  'message',
  'space',
  'community',
  'course',
  'download',
  'event',
  'bundle',
  'activity',
]) satisfies z.ZodType<SubjectRef['type']>;

export const notificationCategoryKeySchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,63}$/, 'must be lower case letters, digits and underscores');

export const notificationTypeKeySchema = z
  .string()
  .regex(/^[a-z][a-z0-9_.]{0,63}$/, 'must be a notification type key');

export const notificationChannelKeySchema = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/, 'must be a channel key');

export const notificationCategorySchema = z
  .object({
    key: notificationCategoryKeySchema.describe(
      'The name members see their settings under, such as `mentions`. Unique within the list.',
    ),
    covers: z
      .array(
        z
          .object({
            type: notificationTypeKeySchema.describe(
              'A notification type, such as `comment.created`; `listNotificationTypes` lists them and the reasons each allows.',
            ),
            reasons: z
              .array(reasonSchema)
              .min(1)
              .max(13)
              .describe(
                'Why the person is told, such as `post_author` or `mentioned`. Only the reasons the type allows.',
              ),
          })
          .strict(),
      )
      .min(1)
      .max(50)
      .describe(
        'The type and reason pairs filed under this category. A pair already covered by an earlier category stays with that one.',
      ),
    channels: z
      .record(
        notificationChannelKeySchema,
        z
          .object({
            default: z
              .boolean()
              .describe('Whether the channel is on for a person who has not changed it.'),
            locked: z
              .boolean()
              .describe('When true, people cannot change it and `default` always applies.'),
          })
          .strict(),
      )
      .describe(
        'The channels the category is delivered on, keyed by channel, such as `email` or `inApp`; `listNotificationChannels` lists the configured ones. A channel left out is never used for this category.',
      ),
    perSpace: z
      .boolean()
      .optional()
      .describe(
        'Community lists only. When true, members can set the category for each space separately. Absent means false.',
      ),
    spaceDefaults: z
      .record(z.string().min(1).max(64), z.record(notificationChannelKeySchema, z.boolean()))
      .optional()
      .describe(
        'Needs `perSpace`. The default per channel for a space, keyed by space id and then by channel; it replaces the channel `default` in that space for a person with no setting of their own for the category.',
      ),
  })
  .strict() satisfies z.ZodType<NotificationCategory>;

export const notificationCategoryListSchema = z.array(notificationCategorySchema).max(100);

export const notificationCategoryListInUseSchema = z.object({
  categories: z.array(notificationCategorySchema),
  source: z
    .enum(['default', 'stored'])
    .describe('`default` while the list in use is the server default, `stored` once one is saved'),
});
export type NotificationCategoryListInUse = z.infer<typeof notificationCategoryListInUseSchema>;
