---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

Modules, activities and spaces are read and changed at their own URL, path parameters are named after their resource, and fields that depended on the caller's permissions now return their real value or leave the shape.

**Moved**

- `getActivity`: `GET /api/activities/:activityId` (was `/api/courses/:courseId/activities/:activityId`). The activity carries `courseId` and `moduleId`.
- `updateActivity`, `deleteActivity`: `PATCH` and `DELETE /api/activities/:activityId` (were under `/api/courses/:courseId/modules/:moduleId/activities/:activityId`).
- `createActivity`: `POST /api/modules/:moduleId/activities`. `reorderActivities`: `POST /api/modules/:moduleId/activities/reorder`. `updateModule`, `deleteModule`: `PATCH` and `DELETE /api/modules/:moduleId`. Each still returns the course's module tree.
- `getSpace`, `updateSpace`, `deleteSpace`: `/api/spaces/:spaceId`. `setSpaceTopics`: `PUT /api/spaces/:spaceId/topics`. `setSpaceSubscription`: `PUT /api/spaces/:spaceId/subscription`. `addSpaceLink`, `removeSpaceLink`, `reorderSpaceLinks`: `/api/spaces/:spaceId/links`, `/links/:linkId`, `/links/order`.
- `listCommunitySpaceMembers`, `addCommunitySpaceMember`: `/api/spaces/:spaceId/members`. `inviteCommunitySpaceMember`: `POST /api/spaces/:spaceId/invites`. `approveCommunitySpaceRequest`, `declineCommunitySpaceRequest`, `removeCommunitySpaceMember`: `POST /api/spaces/:spaceId/members/:orgUserId/approve|decline|remove`. `requestSpaceMembership`, `acceptSpaceInvite`, `refuseSpaceInvite`, `leaveSpace`: `/api/spaces/:spaceId/requests|accept|refuse|departure`.
- The space lists and space creation stay at `/api/communities/:communityId/spaces`; the course's modules and activities lists, module creation and module reordering stay under `/api/courses/:courseId`.
- MCP: `get_space`, `update_space`, `delete_space`, `set_space_topics`, `add_space_link`, `remove_space_link`, `reorder_space_links`, `list_space_members` and the space member tools take `spaceId` without `communityId`. `rename_module` and `delete_module` take `moduleId` without `courseId`.

**Renamed path parameters**

- `courseId` on `getCourse`, `updateCourse`, `deleteCourse` and `getCourseAnalytics` (was `id`).
- `automationId` on `getAutomation`, `updateAutomation`, `deleteAutomation`, `listAutomationRuns` and `rerunAutomationRun`; `webhookId` on `getWebhook`, `updateWebhook`, `deleteWebhook`, `getWebhookSecret` and `rotateWebhookSecret`; `integrationId` on `getConnection`, `configureConnection`, `reconnectIntegration`, `invokeConnectionAction` and `disconnectIntegration`; `assetId` on `getAsset`, `confirmAsset` and `deleteAsset`; `apiKeyId` on `deleteApiKey` (all were `id`). The MCP automation and webhook tools take `automationId` and `webhookId`.

**Reshaped**

- `updateActivity`: `settings` is an object whose keys replace the same keys of the stored settings; keys left out keep their value, and leaving `settings` out keeps all of them. `{ "settings": { "published": true } }` publishes without sending the rest.
- `getSpace` returns `SpaceDetail`. A space the caller cannot open comes back whole: `description`, `capacity`, `settings`, `topics` and `links` carry their values, `locked` is true and `subscription` is null. `description` and `settings` are no longer nullable.
- `getDownload`: `accessCount` is removed. A caller with `access:read` reads the number of active grants to a download from `listEntitlements` with `contentId` and `status=active`.
- Events: `settings.notifications` carries its value for every caller and is no longer nullable.
- Communities: `member` is removed from the community shape; a returned community is always one the caller is a member of.
- Course rows: `progress` also carries `lastActivityAt`, and is null unless the course is published and the caller holds an active grant to it, the same rule as the `granted` filter.
- `listContent` lists communities only to a caller who holds `communities:read`; `communities:moderate` alone no longer adds them.
- `listEnrollmentSeries` with `contentId` needs `progress:read` on a course, `events:read` on an event or `communities:moderate` on a community; a download's series needs none of these and is refused. An item of a type the caller's permission does not cover answers 404.
- Events and communities sort by title ignoring case, as courses and downloads do.

**Added**

- `listCourses`: `progress` filter (`not_started`, `in_progress`, `completed`, over the courses a grant opens to the caller) and the sort keys `progress` and `lastActivityAt`, with `-` for descending; courses without that value come last.
- `listCourses`, `listDownloads`, `listEvents`, `listCommunities`: `permitted` filter. `true` keeps the items the caller holds the type's read permission on, `false` the ones seen only through a grant (or, for an event, because it is published and public).
- `listEntitlements`: `expiresBefore` keeps the grants that end at or before that time.
