---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

A member's own profile, devices and notification settings are read through the identity queries `getMemberProfile`, `listMemberDevices`, `getMemberDevice`, `getMemberNotificationSettings` and `getMemberCommunityNotificationSettings`.

- `getMemberProfile`, `GET /api/member/profile`, and `updateMemberProfile`, `PATCH /api/member/profile`: `userId`, `displayName`, `headline`, `bio`, `imageAssetId`, `imageUrl`, `extra`, `createdAt` and `updatedAt`. `createdAt` and `updatedAt` are null until the profile is first saved; they were the Unix epoch before. `imageAssetId` is null when no photo is set and when the photo was uploaded in another organization; `imageUrl` is null when `imageAssetId` is.
- `listMemberDevices`, `GET /api/member/devices`, and `registerMemberDevice`, `POST /api/member/devices`: one device shape, `id`, `provider` (`apns`, `fcm` or `webpush`), `token`, `p256dh`, `auth`, `appId`, `environment` (`production`, `sandbox` or null) and `lastSeenAt`. `registerMemberDevice` did not return `lastSeenAt` before.
- `getMemberNotificationSettings`, `GET /api/member/settings/notifications` (`NotificationSettings`, was `OrgNotificationSettings`), and `getMemberCommunityNotificationSettings`, `GET /api/member/communities/{communityId}/settings/notifications` (`CommunityNotificationSettings`): `categories`, each `key`, `perSpace`, `channels` (each `channel`, `enabled`, `default`, `source`, `locked`) and `spaces`, which is null for a category that is not per space instead of missing. The community settings also carry `communityId` and `digest`.
- `setMemberNotificationSettings` and `setMemberCommunityNotificationSettings` answer 200 with the settings as the GET reads them afterwards, in place of 204.
- `@headless-lms/core/schemas` exports `profileDetailSchema`, `deviceListItemSchema`, `deviceDetailSchema`, `pushProviderSchema`, `apnsEnvironmentSchema`, `notificationSettingsSchema`, `communityNotificationSettingsSchema`, `notificationSettingsCategorySchema`, `notificationSettingChannelSchema` and `channelSourceSchema`, with their types in `@headless-lms/core/types`.
