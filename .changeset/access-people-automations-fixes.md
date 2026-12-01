---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

Reads of people, grants, space members, automation runs and notifications return every field they allow, and their permissions follow one rule: the people permission of an item covers that item's people, and data across items needs `people:read` and `access:read`.

**Moved**

- The space member list and commands are keyed by the space: `GET /api/spaces/:spaceId/members` (`listSpaceMembers`, was `listCommunitySpaceMembers`), `POST /api/spaces/:spaceId/members` (`addSpaceMember`, was `addCommunitySpaceMember`), `POST /api/spaces/:spaceId/invites` (`inviteSpaceMember`, was `inviteCommunitySpaceMember`), `POST /api/spaces/:spaceId/members/:orgUserId/approve` (`approveSpaceRequest`), `.../decline` (`declineSpaceRequest`), `.../remove` (`removeSpaceMember`), `POST /api/spaces/:spaceId/requests` (`requestSpaceMembership`), `/accept` (`acceptSpaceInvite`), `/refuse` (`refuseSpaceInvite`) and `/departure` (`leaveSpace`). The `/api/communities/:communityId/spaces/:spaceId/...` routes are removed. The MCP tools `list_space_members`, `add_space_member`, `invite_space_member`, `approve_space_request`, `decline_space_request` and `remove_space_member` take `spaceId` without `communityId`. The entitlements service commands and the `listSpaceMembers` and `getSpaceMember` queries take the space id without the community id.
- `rerunAutomationRun` is `POST /api/automations/runs/:runId/rerun`, keyed by the run id alone; the MCP tool `rerun_automation_run` takes `runId` only.
- `requestUpload` is `POST /api/assets`; `POST /api/uploads` is removed.

**Added**

- `getAutomationRun`, `GET /api/automations/runs/:runId`, and the MCP tool `get_automation_run`: one run in the shape of a runs list row.
- The MCP tool `get_automation`: one workflow in the shape of a `list_automations` row.

**Reshaped**

- `listGrants` (`GET /api/entitlements`) and `getGrant`: the holder's `firstName`, `lastName`, `email` and `image` are always filled for an allowed caller. Every grant needs `access:read` and `people:read`; the grants to one item (`contentId`) also open with the item's people permission: `progress:read` on a course, `events:read` on an event, `communities:moderate` on a community. 404 when the item is not of a type the caller holds that permission for. `getGrant` shows an event grant to an `events:read` holder (was `events:write`).
- `listEnrollmentSeries` with `contentId` needs the item's people permission (`progress:read` on a course, `events:read` on an event, `communities:moderate` on a community) instead of `progress:read`.
- `listEventAttendees` rows have `email`.
- `listCommunityMembers`, `listSpaceMembers` and `getSpaceMember` rows have no `email`, and `search` no longer matches emails. A holder of `communities:moderate` on the community reads its member list without being a member. Active placements of people who no longer hold the community are left out of the space roster and its `counts`, as from the space's `memberCount`.
- `getCommunityAnalytics` needs `communities:moderate` on the community (was `communities:read`).
- `listRoleHolders` answers 404 for an id the organization has no content item with (was an empty page).
- `listPeople`: `team=true` keeps people whose org role, or a role they hold on an item, has its `team` flag set. The `firstName` and `-firstName` sort keys are removed; `name` sorts the same way.
- `listRoles?grantable=true` needs `api_keys:write` and a signed-in person, as `createApiKey` does; an API key or app token gets 403.
- `listAutomationRuns` and `getAutomationRun` leave out runs of an event the caller may not read, by the same permissions a webhook on that event needs. `createAutomation`, `updateAutomation` and `rerunAutomationRun` answer 403 when the caller lacks the read permission of an event trigger or of the run's event.
- `AutomationRunListItem.actionResults` items use the `AutomationActionResult` schema.
- The MCP tool `list_media` is renamed `list_assets`.
- The `access:read`, `communities:read`, `communities:moderate`, `events:read` and `progress:read` catalog descriptions state what each now covers.
- `ContentService.getDmSettings` takes `(orgId, communityId)`. `OrganizationService.displayNames(orgId, orgUserIds)` and `IdentityService.displayNames(userIds)` return the names people show under; the `NotificationTexts` port and `DrizzleNotificationTexts` are removed.
