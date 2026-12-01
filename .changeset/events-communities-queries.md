---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

Events, communities and spaces are one resource each, read through queries.

**Reshaped**

- `listEvents`, `GET /api/events`: needs no permission. A caller gets every event they hold `events:read` on, the published and canceled events an active grant opens to them, and the published `public` events. Each row has `orgId`, `id`, `type`, `title`, `description`, `thumbnailAssetId`, `thumbnailUrl`, `status`, `startsAt`, `endsAt`, `timeZone`, `location`, `recording`, `settings` (`type`, `capacity`, `notifications`, `replay`), `createdAt`, `updatedAt`, `attendeeCount`, `placesLeft`, `attendees` (the first 10, each `orgUserId`, `name`, `avatarUrl`) and `attending`. `location` is null for a caller who neither attends nor holds `events:read` on the event; `recording` is null for them, and for an attendee until the event has ended with `settings.replay` on; `settings.notifications` is null without `events:read`. The query takes `page`, `pageSize`, `search`, `sort` (`startsAt`, `title`, each with `-` for descending), `status`, `from`, `to`, `when` (`upcoming` or `past`) and `attending`.
- `getEvent`, `GET /api/events/:eventId`: the same fields plus `files`, the attached files in order, each with `id`, `eventId`, `assetId`, `seq`, `displayName`, `filename`, `contentType`, `size`, `url`, `createdAt` and `updatedAt`. `files` is empty for a caller who neither attends nor holds `events:read` on the event. 404 for an event the caller does not see.
- `createEvent`, `updateEvent` and `cancelEvent` return the event as `getEvent` does. `addEventAsset`, `reorderEventAssets`, `renameEventAsset` and `removeEventAsset` return the event as `getEvent` does, in place of the list of files.
- `getEventCalendar` moved to `GET /api/events/:eventId/calendar` (was `GET /api/member/events/:eventId/calendar`).
- `listCommunities`, `GET /api/communities`: needs no permission. A caller gets every community they hold `communities:read` or `communities:moderate` on, and the published communities an active grant opens to them. Each row has the community fields (`orgId`, `id`, `type`, `title`, `slug`, `description`, `status`, `thumbnailAssetId`, `thumbnailUrl`, `settings`, `createdAt`, `updatedAt`) plus `memberCount`, `spaceCount` and `member`. `sort` takes `title`, `slug`, `status`, `createdAt` and `updatedAt`, each with `-` for descending; another value is a 400.
- `getCommunity`, `GET /api/communities/:communityId`: the same fields; 404 for a community the caller does not see. `createCommunity` and `updateCommunity` return the community as `getCommunity` does.
- `updateCommunity`, `PATCH /api/communities/:communityId`, takes `settings`: the direct-message settings and `digest`. Publish and unpublish with `status`.
- `listSpaces`, `GET /api/communities/:communityId/spaces` (was `listCommunitySpaces`), and `getSpace`, `GET /api/communities/:communityId/spaces/:spaceId`: need no permission, for a caller who sees the community. Each space has `orgId`, `id`, `communityId`, `name`, `description`, `seq`, `accessRule`, `capacity`, `settings`, `coverAssetId`, `backgroundAssetId`, `iconAssetId`, `coverUrl`, `backgroundUrl`, `iconUrl`, `createdAt`, `updatedAt`, `topics`, `links` (each with `type` and `title`), `memberCount`, `standing` (the status of the caller's place, or null), `locked`, `full` and `subscription`. A space the caller cannot open has `locked` true, `description`, `capacity`, `settings` and `subscription` null, and `topics` and `links` empty. A `by_invite` space is left out unless the caller opens every space or holds a place in it that is not revoked.
- `createSpace`, `updateSpace`, `setSpaceTopics`, `addSpaceLink`, `removeSpaceLink` and `reorderSpaceLinks` return the space as `getSpace` does, and `reorderSpaces` returns the spaces as `listSpaces` does.

**Removed**

- `listMemberEvents`, `GET /api/member/events`, and `getMemberEvent`, `GET /api/member/events/:eventId`. Read events with `listEvents` and `getEvent`. The `viewer` flags are gone: `attending` is on the event, and permissions come from `GET /api/access/permissions`.
- `listEventAssets`, `GET /api/events/:eventId/assets`. The files are on `getEvent`.
- `getMemberCommunityHome`, `GET /api/member/communities/:communityId/home`, and `getMemberSpace`, `GET /api/member/communities/:communityId/spaces/:spaceId`. Read the community with `getCommunity` and its spaces with `listSpaces` and `getSpace`.
- `publishCommunity`, `unpublishCommunity` and `patchCommunitySettings`. Use `updateCommunity` with `status` or `settings`.

**MCP tools**

- `list_events` and `get_event` return the event fields above and take the list's filters. `create_event`, `update_event`, `cancel_event`, `add_event_file`, `rename_event_file`, `reorder_event_files` and `remove_event_file` return the event.
- Added `get_community` and `get_space`. `list_communities` and `list_spaces` return the fields above; `list_spaces` and `reorder_spaces` return `{ spaces }`. `create_community` and `update_community` return the community, and the space tools return the space.
- `update_community` takes `settings`. Removed `update_community_messaging` and `list_event_files`.

**For code built on the packages**

- `@headless-lms/core/content` exports `ContentQueries`, `contentQueryAccess`, the scopes `EventsScope`, `CommunitiesScope` and `SpacesScope`, `PermissionReach` and `eventCalendar(entry, now)`. `@headless-lms/core/schemas` exports `eventListItemSchema`, `eventDetailSchema`, `eventsQuerySchema`, `eventWhenSchema`, `eventCalendarEntrySchema`, `communityListItemSchema`, `communityDetailSchema`, `communitiesQuerySchema`, `communitySortSchema` and `spaceListItemSchema`, with their types in `@headless-lms/core/types`. `memberEventSchema`, `memberEventSummarySchema`, `memberEventViewerSchema`, `memberEventsQuerySchema`, `listEventsQuerySchema` and `listCommunitiesQuerySchema` are gone.
- `@headless-lms/adapter-db` exports `DrizzleContentQueries`, which takes `roles`, `fileUrls` and the `AssetLinks` from `createAssetLinks` to sign the files and draft images it returns. `DrizzleContentRepository` no longer has `listEvents`, `findEventsByIds`, `listEventAssetsFor` and `listCommunities`, and `DrizzleMemberRepository` keeps only `directory`.
- The server's container has `queries.content`.
- `ContentService` no longer has `listEvents`, `getEvent`, `findEvents`, `listEventAssets`, `eventFilesFor`, `listCommunities`, `getCommunity`, `getSpace`, `getCommunitySpace`, `publishCommunity`, `unpublishCommunity` and `patchCommunitySettings`. `createEvent`, `createCommunity` and `createSpace` return the new id, and the other event, community and space commands return nothing. `lookupEvent(orgId, eventId)` and `lookupSpace(orgId, spaceId)` return the stored event and the stored space with its topics and links, or null, for a rule check in another context; entitlements and discussion use them in place of `getEvent` and `getSpace`.
- `MemberReportService` no longer has `getEvent`, `listEvents`, `eventCalendar`, `eventAttendees`, `communityHome` and `communitySpace`, `MemberReportServiceParams` no longer takes `subscriptions`, `apps` and `now`, and the types `CommunityHome`, `CommunityHomeSpace`, `CommunityViewer`, `LockedCommunitySpace` and `OpenCommunitySpace` are gone.
