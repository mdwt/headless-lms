---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

The people of an organization are one resource, read through queries.

**Added**

- `getPerson`, `GET /api/organizations/people/:orgUserId`: one person in the shape of a row of the people list. 404 for an id the organization does not have.

**Reshaped**

- `listPeople`, `GET /api/organizations/people` (was `listTeam`): every person of the organization, invited people included. Each row has `id`, `firstName`, `lastName`, `email`, `image`, `status` (`active` or `invited`), `joinedAt`, `invitedAt`, `orgRole` (`key`, `name`), `isOwner`, `items` (each `contentId`, `contentType`, `title`, `roleKey`, `roleName`), `entitlementCount`, `avgProgress` and `lastActiveAt`. `joinedAt` is null for an invited person, and the dates are date-times. The query takes `page`, `pageSize`, `search`, `sort`, `status`, `orgRole`, `team` and `withoutAccessTo`. `status` and `orgRole` take several values, repeated or separated by commas. `orgRole` (was `roleKey`) filters on the org role only, `member` included. `team=true` keeps the people the old list returned. `sort` takes `name`, `firstName`, `lastName`, `email`, `role`, `status`, `joinedAt`, `invitedAt`, `entitlementCount`, `avgProgress` and `lastActiveAt`, each with `-` for descending; another value is a 400.
- `listRoleHolders`, `GET /api/organizations/content/:contentId/roles` (was `listRolesOn`): takes `page` and `pageSize` and returns a page (`rows`, `total`, `page`, `pageSize`) in place of an array. Each row has `orgUserId`, `roleKey`, `roleName`, `contentId`, `contentType`, `firstName`, `lastName`, `email`, `image` and `communityMember`.
- `setOrgRole`, `assignRole` and `unassignRole` return the person as `getPerson` does, in place of the list of their assignments.
- `listRoles`, `getRole`, `createRole`, `updateRole` and `resetRole` return the same role fields as before (`key`, `name`, `description`, `base`, `levels`, `team`, `permissions`, `system`, `added`, `customized`, `holders`, `givable`). `holders` now has one definition in all five: the people who hold the role as their org role, on their pending invite or on a content item, each counted once. Member is counted.
- `deleteRole`, `DELETE /api/organizations/roles/:key`, is refused with a 409 while a pending invite carries the role, as it is while an assignment does. The count in the message is the people who hold the role, each counted once, plus the pending invites that carry it.
- `image` on a person and on a role holder is the public URL of the profile photo the person set, or null. It was read from the sign-in provider's account before.

**Removed**

- `listStudents`, `GET /api/students`. Read students with `listPeople` and `orgRole=member`.
- `getStudent`, `GET /api/students/:id`. Read one person with `getPerson`.
- `listPersonRoles`, `GET /api/organizations/people/:orgUserId/roles`. `getPerson` returns the org role and the roles on content items.

**MCP tools**

- Added `list_people` and `get_person`, with the people list's filters and the person's fields.
- `list_role_holders` (was `list_roles_on_content`) is paged and returns each holder's name, email and `communityMember`.
- `set_org_role`, `assign_role` and `unassign_role` return the person. `list_roles`, `get_role`, `update_role`, `create_role` and `reset_role` return the one `holders` count.
- Removed `list_students`, `list_team` and `list_person_roles`; use `list_people` and `get_person`. Removed `invite_student`; use `invite_person`.

**For code built on the packages**

- `@headless-lms/core/shared/queries` exports `QueryScope`, `QueryAccess`, `GuardedQueries` and `guardQueries`. `@headless-lms/core/organizations` exports `OrganizationsQueries`, `organizationsQueryAccess`, `OrgRoleSet` and `orgRoleSet`. `@headless-lms/core/schemas` exports `personListItemSchema`, `personDetailSchema`, `peopleQuerySchema`, `peopleSortSchema`, `itemRoleSchema`, `roleHolderListItemSchema`, `roleHoldersQuerySchema` and `roleDetailSchema`, with their types in `@headless-lms/core/types`.
- `@headless-lms/adapter-db` exports `QueryDb` and `DrizzleOrganizationsQueries`. `DrizzleOrganizationsRepository` no longer has `findTeam`, `holdersOn` and `holderCounts`, and `DrizzleAdminRepository` no longer has `listStudents`, `getStudent` and `listTeamInviteEmails`.
- The server's container has `queries.organizations`.
- `OrganizationService` no longer has `listRoles`, `getRole`, `listTeam`, `listAssignments` and `listAssignmentsOn`. `updateRole`, `resetRole`, `setOrgRole`, `assignRole` and `unassignRole` return nothing, and `createRole` returns the new role's key. `findRole(orgId, key)` returns a role of the organization or null. `OrganizationServiceParams` takes `fileUrls`, and `GrantReader` and `ContentItemReader` are reduced to `holdsAnyGrant` and `contentTypeOf`. The types `Member`, `MembersQuery`, `MemberStatus`, `AssignmentView`, `RoleHolder`, `RoleView`, `TeamRow` and `TeamQuery` are gone; `ItemRole` and `Page` are exported from `@headless-lms/core/types`, no longer from `@headless-lms/core/organizations`.
- `AdminReportService` no longer has `listStudents` and `getStudent`, and the types `Student`, `StudentRow`, `StudentItem` and `StudentsQuery` are gone.
- `UserDetails` from identity no longer has `image`, and identity's repository no longer reads the sign-in provider's tables.
- `OrganizationService.getOrgUsersByEmails`, `IdentityService.getUsersByEmails` and `IdentityRepository.findUsersByEmails` are gone; the removed student list was their only caller.
