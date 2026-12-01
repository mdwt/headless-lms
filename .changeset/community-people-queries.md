---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

The members of a community and of a space, the caller's organization and the roles a caller can put on an API key are read through queries, one list per resource.

**Added**

- `getOrganization`, `GET /api/organizations/current`: the organization the request acts in, as `id`, `name`, `slug` and `createdAt`. For any active member of the organization, an API key or an app token included.
- `listRoles`, `GET /api/organizations/roles`, takes `grantable`. `grantable=true` keeps the roles whose every permission the caller holds on the organization or on any content item, the roles the caller can put on an API key, and is open to a caller with `api_keys:write` who does not hold `roles:read`.

**Reshaped**

- `listCommunityMembers`, `GET /api/communities/:communityId/members`: the one list of the members of a community. A member is a person an active grant opens the published community to, directly or through a bundle, or who holds `communities:read` on it; the owner and admins are now listed. Open to a caller who holds `communities:read` or `communities:moderate` on the community or is a member of it, with 404 for anyone else; it needed `access:read`. Each row has `orgUserId`, `firstName`, `lastName`, `displayName`, `headline`, `bio`, `image`, `email`, `team`, `roleName` and `opensEverySpace`; `id` is now `orgUserId`. `email` is filled for a caller who holds `people:read` and null otherwise. The query takes `search`, `team`, `notInSpace`, `excluding` and `sort` (`name`, `firstName`, `lastName`, each with `-` for descending; `name` by default).
- `listCommunitySpaceMembers`, `GET /api/communities/:communityId/spaces/:spaceId/members`: each placement with the person joined, as `id` (the placement), `orgUserId`, `firstName`, `lastName`, `displayName`, `headline`, `bio`, `image`, `email`, `team`, `roleName`, `status`, `source`, `createdAt` and `updatedAt`, and `counts` per status on the page. Open to a caller who can open the space or holds `communities:moderate` on the community; a moderator sees every placement, anyone else `active` ones only. `email` is filled for a caller who holds `people:read`. The query takes `status`, `search` and `sort` (`createdAt`, `updatedAt`, `name`, each with `-` for descending; `createdAt` by default).
- `addCommunitySpaceMember`, `inviteCommunitySpaceMember`, `approveCommunitySpaceRequest`, `removeCommunitySpaceMember`, `requestSpaceMembership` and `acceptSpaceInvite` return the placement in the shape of a `listCommunitySpaceMembers` row. `declineCommunitySpaceRequest`, `refuseSpaceInvite` and `leaveSpace` delete the placement and answer 204 with no body.
- `requestSpaceMembership`, `acceptSpaceInvite`, `refuseSpaceInvite` and `leaveSpace` moved from `/api/member/communities/:communityId/spaces/:spaceId/...` to `POST /api/communities/:communityId/spaces/:spaceId/requests`, `/accept`, `/refuse` and `/departure`.
- `getMyPermissions`, `GET /api/access/permissions`, has `orgUserId`, the caller's org user id.
- `getCommunity` and `listCommunities`: `memberCount` counts the members as `listCommunityMembers` lists them, holders of `communities:read` on the community included. A grant to a draft community no longer counts.
- `createOrganization`, `updateOrganization`, `createPlatformOrganization` and `getPlatformOrganization` declare `createdAt` as a date-time. The value sent is unchanged.

**Removed**

- `listCommunitySpaceRoster`, `GET /api/communities/:communityId/spaces/:spaceId/roster`. Use `listCommunitySpaceMembers`.
- `getMemberCommunityDirectory`, `GET /api/member/communities/:communityId/directory`. Use `listCommunityMembers`.
- `getMemberViewer`, `GET /api/member/viewer`. Use `getMyPermissions`.
- `getMemberOrg`, `GET /api/member/org`. Use `getOrganization`.
- `listApiKeyRoles`, `GET /api/access/api-keys/roles`. Use `listRoles` with `grantable=true`.

**MCP tools**

- `list_community_members` returns the reshaped member rows, takes `team`, `excluding` and `sort`, and declares its output.
- `list_space_members` returns placements with the person joined and `counts`, takes `status`, `search` and `sort`, and declares its output.
- `add_space_member`, `invite_space_member`, `approve_space_request` and `remove_space_member` return the placement as `list_space_members` shows it and declare their output. `decline_space_request` returns nothing.
- `list_roles` takes `grantable`.

**For code built on the packages**

- `@headless-lms/core/entitlements` exports `CommunityPeopleScope`, and `EntitlementsQueries` has `listCommunityMembers`, `listSpaceMembers` and `getSpaceMember`. `@headless-lms/core/organizations` exports `RolesScope`; `OrganizationsQueries.listRoles` takes a `RolesQuery` before the scope, and `OrganizationsQueries` has `getOrganization`. `@headless-lms/core/schemas` exports `communityMemberListItemSchema`, `communityMemberSortSchema`, `communityMembersQuerySchema`, `spaceMemberListItemSchema`, `spaceMemberDetailSchema`, `spaceMemberSortSchema`, `spaceMembersQuerySchema`, `spaceMemberCountsSchema`, `spaceMembersPageSchema`, `rolesQuerySchema`, `organizationDetailSchema` and `viewerPermissionsSchema`, with their types in `@headless-lms/core/types`.
- `DrizzleEntitlementsQueries` takes `roles` beside `fileUrls`. `CommunityPeopleScope` carries `reads` and `moderates` as `PermissionReach`.
- `EntitlementsService` no longer has `listSpaceMembers`, and `EntitlementsRepository` no longer has `listSpaceMembers`; the type `SpaceMembersQuery` is gone from `@headless-lms/core/entitlements` and now names the query of the space member list in `@headless-lms/core/types`.
- `OrganizationService` no longer has `portalIdentity`, `listOrgUserIds` and `listApiKeyRoles`. The types `OrgUserIdsQuery` and `ApiKeyRole` are gone from `@headless-lms/core/organizations`.
- `@headless-lms/core/reporting/admin` is removed with `AdminReportService`, and `@headless-lms/adapter-db` no longer exports `DrizzleAdminRepository` and `DrizzleMemberRepository`. `MemberReportService` no longer has `directory` and `viewer`, `MemberReportServiceParams` no longer takes `repo`, `MemberReportRepository` is gone, and its `people` no longer needs `holders`, `permissionsOfMany` and `listOrgUserIds`. The reporting types `CommunityMember`, `CommunityMembersQuery`, `SpacePlacementStatus`, `SpaceRosterEntry`, `SpaceRosterPage`, `SpaceRosterQuery`, `SpaceRosterRow`, `PeopleReader`, `PermissionsReader`, `SpaceOpenersReader`, `DirectoryEntry`, `DirectoryQuery`, `DirectoryRow` and `MemberViewer` are gone, as are the repository methods `communityMembers`, `spaceRoster` and `directory`.
