import { z } from 'zod';
import {
  communityNotificationSettingsSchema,
  notificationCategoryKeySchema,
  notificationChannelKeySchema,
  notificationCategoryListSchema,
  notificationCategoryListInUseSchema,
  notificationCategorySchema,
  notificationDetailSchema,
  notificationListItemSchema,
  notificationScopeSchema,
  notificationSettingsSchema,
  notificationTypeKeySchema,
  notificationUnreadCountsSchema,
  reasonSchema,
} from '@headless-lms/core/schemas';
import type { NotificationListPage } from '@headless-lms/core/types';
import { PageQuery, paginated, queryBoolean, type Matches } from './shared.js';

export const NotificationIdParam = z.object({
  notificationId: z.string().describe('The id of one of your notifications'),
});

function commaSeparated<T extends string>(item: z.ZodType<T, string>, description: string) {
  return z
    .string()
    .max(2000)
    .transform((value) =>
      value
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part.length > 0),
    )
    .pipe(z.array(item).min(1).max(50))
    .describe(description);
}

function scopeMatchesCommunity(
  filter: { scope?: 'org' | 'community'; communityId?: string; includeOrg?: boolean },
  ctx: z.RefinementCtx,
): void {
  if (filter.scope === 'org' && filter.communityId !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['communityId'],
      message: '`communityId` implies `scope=community`; it cannot go with `scope=org`',
    });
  }
  if (filter.includeOrg === true && filter.communityId === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['includeOrg'],
      message: '`includeOrg` goes with `communityId`',
    });
  }
  if (filter.includeOrg === true && filter.scope !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['includeOrg'],
      message: '`includeOrg` cannot go with `scope`',
    });
  }
}

const notificationFilterShape = z
  .object({
    scope: z
      .enum(['org', 'community'])
      .optional()
      .describe('`org`: the org list only; `community`: notifications in any community'),
    communityId: z
      .string()
      .min(1)
      .max(64)
      .optional()
      .describe('Notifications in this community; implies `scope=community`'),
    includeOrg: queryBoolean()
      .optional()
      .describe(
        'With `communityId`, `true` adds the org list (notifications in no community); not with `scope`',
      ),
    category: commaSeparated(
      notificationCategoryKeySchema,
      'One or more category keys, comma separated',
    ).optional(),
    reason: commaSeparated(
      reasonSchema,
      'One or more reasons, comma separated; matches any',
    ).optional(),
    type: commaSeparated(
      notificationTypeKeySchema,
      'One or more types, comma separated',
    ).optional(),
    unread: queryBoolean().optional().describe('`true` for unread notifications only'),
  })
  .strict();

export const NotificationFilterQuery = notificationFilterShape.superRefine(scopeMatchesCommunity);

export const NotificationListQuery = PageQuery.extend(notificationFilterShape.shape)
  .strict()
  .superRefine(scopeMatchesCommunity);

export const NotificationListItem = notificationListItemSchema;
export type NotificationListItem = z.infer<typeof NotificationListItem>;

export const NotificationDetail = notificationDetailSchema;
export type NotificationDetail = z.infer<typeof NotificationDetail>;

export const NotificationsPage = paginated(NotificationListItem).extend({
  unreadCount: z
    .number()
    .int()
    .min(0)
    .describe('Unread notifications matching the same filters, across every page'),
});
type _NotificationsPageMatches = Matches<NotificationListPage, z.infer<typeof NotificationsPage>> &
  Matches<z.infer<typeof NotificationsPage>, NotificationListPage>;

export const NotificationUnreadCounts = notificationUnreadCountsSchema;

export const NotificationCategory = notificationCategorySchema;

export const NotificationCategoryList = notificationCategoryListInUseSchema;

export const ReplaceNotificationCategories = z
  .object({
    categories: notificationCategoryListSchema.describe(
      'The whole ordered list; a notification is filed under the first category that matches',
    ),
  })
  .strict();

export const NotificationListScopeQuery = z
  .object({
    scope: z
      .enum(['org', 'community'])
      .describe(
        'Which category list the types are for: `org` for the organization list, `community` for a community list.',
      ),
  })
  .strict();

export const NotificationTypeInfo = z.object({
  type: z.string(),
  scopes: z.array(notificationScopeSchema),
  reasons: z.array(reasonSchema),
});
export const NotificationTypeInfos = z.array(NotificationTypeInfo);

export const NotificationChannelInfos = z.array(z.object({ channel: z.string() }));

export const NotificationSettings = notificationSettingsSchema;

export const CommunityNotificationSettings = communityNotificationSettingsSchema;

export const PatchNotificationSettings = z
  .object({
    settings: z
      .array(
        z
          .object({
            category: notificationCategoryKeySchema,
            spaceId: z.string().min(1).max(64).optional(),
            channel: notificationChannelKeySchema,
            enabled: z
              .boolean()
              .nullable()
              .describe('null removes your choice, so the default applies again'),
          })
          .strict(),
      )
      .min(1)
      .max(200),
  })
  .strict();
