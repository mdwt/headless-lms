---
"@headless-lms/core": patch
"@headless-lms/server": patch
"@headless-lms/sdk": patch
---

The notification category shape read and written by `getOrgNotificationCategories`, `replaceOrgNotificationCategories`, `getCommunityNotificationCategories` and `replaceCommunityNotificationCategories` now describes each field: `key`, `covers` (`type`, `reasons`), `channels` (`default`, `locked`), `perSpace` and `spaceDefaults`. The shape itself is unchanged. `replaceCommunityNotificationCategories` now lists every 422 case, including a type that is not a notification type and a category that offers no channel, and `resetCommunityNotificationCategories` states that it answers 204 when no list is stored.
