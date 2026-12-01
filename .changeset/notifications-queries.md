---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

Notifications, unread counts and notification settings are read through queries.

**Reshaped**

- `listMemberNotifications`, `GET /api/member/notifications`: each row (`NotificationListItem`) has `id`, `type`, `scope`, `reasons`, `matchedReason`, `category`, `display`, `community` (`id`, `title`), `space` (`id`, `name`), `actor`, `subject`, `parent`, `createdAt` and `readAt`. `actor` adds `team` and `roleName`, the person's badge in the notification's community: `orgUserId`, `name`, `imageUrl`, `team`, `roleName`. `subject` and `parent` (`NotificationItem`) always carry `type`, `id` and `title`, and `excerpt`, which is the start of the text for a comment or a message and null for anything else; a comment's `title` is the title of its post or lesson, a message's the chat's name. A notification in a community the caller can no longer open is left out of the rows, `total` and `unreadCount`. The page keeps `unreadCount`. Filters, paging and the newest-first order are unchanged.
- `getMemberNotification`, `GET /api/member/notifications/:notificationId`: the same shape (`NotificationDetail`). 404 also for a notification in a community the caller can no longer open.
- `getMemberNotificationUnreadCounts`, `GET /api/member/notifications/unread-counts`: `{ org, communities: [{ communityId, unread }] }`, one entry per community the caller can open, ordered by community id. It now applies the same rule as the list, so each count equals the list's `unreadCount` for that community.
- `getMemberNotificationSettings`, `GET /api/member/settings/notifications` (`NotificationSettings`, was `OrgNotificationSettings`), and `getMemberCommunityNotificationSettings`, `GET /api/member/communities/:communityId/settings/notifications` (`CommunityNotificationSettings`): each category has `key`, `perSpace`, `channels` (each `channel`, `enabled`, `default`, `source`, `locked`) and `spaces`, which is now null for a category that is not per space instead of missing. The community settings keep `communityId` and `digest`.
- `setMemberNotificationSettings` and `setMemberCommunityNotificationSettings` answer 200 with the settings as the GET reads them afterwards, in place of 204.

**For code built on the packages**

- `@headless-lms/core/automations`: `AutomationsQueries` has `listNotifications`, `getNotification` and `getUnreadCounts`, with the scope `NotificationsScope`. `NotificationsService` keeps only `markRead` and `markAllRead`, and `AutomationsRepository` no longer has `listNotifications`, `findNotification` and `unreadCounts`. `ListedNotification`, `NotificationPage`, `UnreadCounts` and `applicableCategories` are gone. The notification channel rules moved here from the server: `buildNotificationRegistries`, `buildNotificationTypeRegistry`, `buildChannelRegistry`, `emailChannel`, `pushChannel`, `emailTemplateFor`, `emailParams`, `renderPushText`, `configuredPushSender` and `EMAIL`. The reads the notification process and the community mail use are built here with `notificationReads`, `communityMailReads` and `mailerLookups`, which take the new `NotificationTexts` port. `CommunityMailReads.memberCommunityTitles` is now `memberCommunityIds`. `notificationExcerpt`, `MENTION_PATTERN` and `UNNAMED_MENTION` are exported.
- `@headless-lms/core/identity`: `IdentityQueries` has `getNotificationSettings` and `getCommunityNotificationSettings`, with the scopes `NotificationSettingsScope` and `CommunityNotificationSettingsScope`, and `notificationSettingsCategories` resolves the categories from the stored rows.
- `@headless-lms/core/entitlements`: `EntitlementsService.contentLostBy(orgId, grant)` returns the items a grant opened that the person no longer opens through any active grant.
- `@headless-lms/core/schemas` exports `notificationListItemSchema`, `notificationDetailSchema`, `notificationItemSchema`, `notificationActorSchema`, `notificationUnreadCountsSchema`, `notificationSettingsSchema`, `communityNotificationSettingsSchema`, `notificationSettingsCategorySchema`, `notificationSettingChannelSchema` and `channelSourceSchema`, with their types in `@headless-lms/core/types`, plus `NotificationsQuery` and `NotificationListPage`.
- `ContentItemTitles`, `DiscussionItemTitles`, the `ItemTitle`, `ItemTitles` and `ItemTitleAccess` types, `PostService.visibleTitles` and `ChatService.titlesFor` are gone. `MemberReportService` no longer has `notifications`, `notification`, `notificationUnreadCounts`, `communityNotificationSettings` and `orgNotificationSettings`, and `MemberReportServiceParams` no longer takes `notifications`, `titles`, `notificationCategories`, `notificationSettings` and `channels`.
- `@headless-lms/adapter-db`: `DrizzleAutomationsQueries` takes `roles` and `fileUrls`, `DrizzleIdentityQueries` takes `notifications` (the type and channel registries), and `DrizzleNotificationTexts` implements `NotificationTexts`.
- The server's container wires the notification reads into `queries.automations` and `queries.identity`.
