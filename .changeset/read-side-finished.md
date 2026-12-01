---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

Every GET reads one query, and every write that returns a resource reads it back through that query. Lint enforces both.

**Added**

- Query `listApps` (organizations) serves `GET /api/apps` and the `list_apps` MCP tool. Each app has `id`, `name`, `slug`, `domain`, `courses` and `community`, as before.
- Query `getOrgApp` (organizations) reads one app in the same shape; `createApp`, `updateApp`, `create_app` and `update_app` return the app through it.
- Query `getOrgNotificationCategories` (organizations) serves `GET /api/notification-categories`; query `getCommunityNotificationCategories` (content) serves `GET /api/communities/:communityId/notification-categories`. Both return `categories` and `source` (`default` or `stored`), as before. A community that does not exist answers 404.
- Query `getGrant` (entitlements) reads one grant as a row of `listEntitlements`. The grant shows to a holder of `access:read`, to its holder, and to a holder of `events:write` on its event or `progress:read` on its course.

**Reshaped**

- `grantEntitlement` (`POST /api/entitlements`), `revokeEntitlement` (`POST /api/entitlements/revoke`), `grant_access` and `revoke_access` return the grant as `listEntitlements` lists it: `orgId`, `id`, `orgUserId`, `bundleId`, `contentId`, `status`, `source`, `grantedAt`, `expiresAt`, `revokedAt`, `createdAt`, `updatedAt`, `firstName`, `lastName`, `email`, `image` and `target` (`type`, `id`, `title`). The holder's name, email and photo are null unless the caller holds `people:read`, the grant is their own, or they hold `events:write` on the event or `progress:read` on the course.
- `createInvite` (`POST /api/organizations/invites`) and `invite_person` return the invited person as `getPerson` reads them, in place of the invite.
- `updateOrganization` (`PATCH /api/organizations`) and `update_organization` return the organization as `getOrganization` reads it.
- `setMessageReaction` and `clearMessageReaction` (`PUT` and `DELETE /api/messages/:messageId/reaction`) return the message as `getMessage` reads it, with its reaction counts and the caller's own reaction, in place of `reactions` and `viewerReaction` alone.
- `replaceOrgNotificationCategories` and `replaceCommunityNotificationCategories` return the list as the matching GET reads it.
- `listAssets` without `media:read`: a caller who holds a content write permission, but not the one of the item named in `contentId`, gets 404, whether the item is of another type, another item or none; it was an empty page for an item of another type and 403 for another item. A member's own upload attached to an item never lists through a content write permission.
- `listCourseLearners` is tagged `Entitlements`; the SDK serves it from `Entitlements` in place of `Reporting`.

**Removed**

- The database view of the content items each active grant opens. A migration drops it; queries use the shared access conditions instead.
- `ContentService`: `findCourse`, `findDownload`, `findEvent`, `findBundle`, `findCommunity`, `listCommunitiesById`, `listSpaces`, `listCourseModules`, `listCourseActivities`, `listActivityOutline` and `listBundleItems`. `getActivity` and `getModule` are `lookupActivity(orgId, activityId)` and `lookupModule(orgId, moduleId)`, and `lookupSpaces(orgId, communityId)` reads the stored spaces of a community.
- `OrganizationService.getOrgUserProfilesByIds` and the `OrgUserProfile` type; `IdentityService.getUsersByIds`, `listUserIds` and `displayName`; `AssetFiles.fileLinks`; `OrgApps.list`.
- `ChatServiceImpl` takes no chat queries and has no `hub`, `messageFor` or `chatFor`. The container builds the `ChatHub` with the guarded chat queries (`views`), and the hub renders each change for each stream's own actor.
