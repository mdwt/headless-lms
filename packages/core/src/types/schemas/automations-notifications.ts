import { z } from 'zod';
import {
  notificationCategoryKeySchema,
  notificationScopeSchema,
  notificationTypeKeySchema,
  reasonSchema,
  subjectTypeSchema,
} from './notifications.js';
import { idSchema, jsonValueSchema } from './shared.js';

export const notificationItemSchema = z
  .object({
    type: subjectTypeSchema.describe('What kind of item it is'),
    id: idSchema,
    title: z
      .string()
      .describe(
        "The item's current title. A space or a bundle gives its name; a comment the title of its post or lesson; a message and a chat the other participants' names joined with commas, or `Group chat` when no one else is left; a lesson without a title an empty string",
      ),
    excerpt: z
      .string()
      .nullable()
      .describe(
        'For a comment or a message, the start of its current text on one line, with each mention written as `@` and the name; at most 280 characters for a comment and 140 for a message. Null for every other item',
      ),
  })
  .strict();
export type NotificationItem = z.infer<typeof notificationItemSchema>;

export const notificationActorSchema = z
  .object({
    orgUserId: idSchema,
    name: z
      .string()
      .nullable()
      .describe(
        'The display name, else the first and last name. Null for a person who has not accepted their invite or has no name',
      ),
    imageUrl: z
      .string()
      .nullable()
      .describe('The public URL of their profile photo. Null when no photo was uploaded here'),
    team: z
      .boolean()
      .describe(
        "True when their role in the notification's community, else their org role, is a team role. False for a notification outside any community",
      ),
    roleName: z
      .string()
      .nullable()
      .describe('The name of that team role. Null when `team` is false'),
  })
  .strict();
export type NotificationActor = z.infer<typeof notificationActorSchema>;

export const notificationListItemSchema = z
  .object({
    id: idSchema,
    type: notificationTypeKeySchema.describe('The notification type, such as `post.replied`'),
    scope: notificationScopeSchema.describe(
      'Where it happened: the org, a community, a space or a chat',
    ),
    reasons: z
      .array(reasonSchema)
      .describe('Every reason the person was told, such as being the post author and following it'),
    matchedReason: reasonSchema.describe(
      'The reason of the pair the category matched, which picks the wording, such as a reply to your comment',
    ),
    category: notificationCategoryKeySchema.describe('The category it was filed under'),
    display: z
      .record(z.string(), jsonValueSchema)
      .describe(
        'Free-form: the text stored when the notification was sent, keyed by the names the notification type declares',
      ),
    community: z
      .object({ id: idSchema, title: z.string() })
      .nullable()
      .describe('The community it happened in. Null outside any community'),
    space: z
      .object({ id: idSchema, name: z.string() })
      .nullable()
      .describe(
        'The space it happened in. Null outside a space and when the space was deleted',
      ),
    actor: notificationActorSchema
      .nullable()
      .describe('Who acted. Null when no one did, or the person was removed from the organization.'),
    subject: notificationItemSchema
      .nullable()
      .describe(
        'What the notification is about, with its current title or excerpt, also when you can no longer open it. Null when it was deleted, for a deleted message, for a comment or post that is not published unless you wrote it or moderate where it is, as the comment and post reads show them',
      ),
    parent: notificationItemSchema
      .nullable()
      .describe(
        "The subject's container, such as a comment's post, also when you can no longer open it. Null when there is none, and in the cases `subject` is null",
      ),
    createdAt: z.coerce.date(),
    readAt: z.coerce.date().nullable().describe('When you first marked it read. Null while unread'),
  })
  .strict();
export type NotificationListItem = z.infer<typeof notificationListItemSchema>;

export const notificationDetailSchema = notificationListItemSchema;
export type NotificationDetail = z.infer<typeof notificationDetailSchema>;

export const notificationUnreadCountsSchema = z
  .object({
    org: z
      .number()
      .int()
      .min(0)
      .describe('Unread notifications in the org list, the ones outside any community'),
    communities: z
      .array(
        z
          .object({
            communityId: idSchema,
            unread: z.number().int().min(0),
          })
          .strict(),
      )
      .describe(
        'One entry per community you can open, by community id, with 0 when none are unread. A community you can no longer open is left out',
      ),
  })
  .strict();
export type NotificationUnreadCounts = z.infer<typeof notificationUnreadCountsSchema>;
