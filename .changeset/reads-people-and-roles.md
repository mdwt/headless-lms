---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

The people of an organization, the holders of a role on an item, the roles, the organization and the caller's own permissions are each one read.

**People**

- `listPeople`, `GET /api/organizations/people`: every person of the organization, invited people included; needs `people:read`. Each row has `id`, `firstName`, `lastName`, `email`, `image`, `status` (`active` or `invited`), `joinedAt` (when the person accepted their invite; null for an invited person), `invitedAt`, `orgRole` (`key`, `name`), `isOwner`, `items` (the roles held on content items, each `contentId`, `contentType`, `title`, `roleKey`, `roleName`), `entitlementCount`, `avgProgress` and `lastActiveAt`. Of an invited person only the email and the role on the organization's own invite are shown; name and photo are null until they accept. Filters: `search`, `email` (keeps the person whose email is exactly that address, ignoring case; an invited person matches on their invite's email), `status` and `orgRole` (several values, repeated or comma-separated; `orgRole` filters on the org role only, `member` included), `team` (`true` keeps people whose org role, or a role they hold on an item, has its `team` flag set) and `withoutAccessTo`. Sort keys: `name` (the default), `lastName`, `email`, `role`, `status`, `joinedAt`, `invitedAt`, `entitlementCount`, `avgProgress` and `lastActiveAt`. Dates are date-times.
- `getPerson`, `GET /api/organizations/people/{orgUserId}`: one person in the shape of a row; 404 for an id the organization does not have.
- `createInvite`, `setOrgRole`, `assignRole` and `unassignRole` return the person as `getPerson` reads them, in place of the invite or the list of assignments.
- `listRoleHolders`, `GET /api/organizations/content/{contentId}/roles`: needs `people:read`; a page (`page`, `pageSize`) of the people who hold a role on one course, download, community or event, oldest assignment first. Each row has `orgUserId`, `roleKey`, `roleName`, `contentId`, `contentType`, `firstName`, `lastName`, `email`, `image` and `communityMember` (whether the holder can open the community; null for another type). People who reach the item through their org role alone are not listed. 404 for an id the organization has no content item with.

**Roles**

- `listRoles`, `GET /api/organizations/roles`, takes `grantable`. Without it, `roles:read` is required. With `grantable=true`, `api_keys:write` and a signed-in person are required instead (an API key or app token gets 403, as `createApiKey` refuses them), and the list keeps the roles whose every permission the caller holds on the organization or on any content item, the roles the caller can put on an API key.
- `listRoles`, `getRole`, `createRole`, `updateRole` and `resetRole` return `key`, `name`, `description`, `base`, `levels`, `team`, `permissions`, `system`, `added`, `customized`, `holders` and `givable`. `holders` has one definition in all five: the people who hold the role as their org role, on their pending invite or on a content item, each counted once; `member` is counted.
- `deleteRole`, and a role update that removes the `org` level, count each person once, pending invites included, and are refused with 409 while a pending invite carries the role; the count in the message is the people who hold the role plus the pending invites that carry it.

**Organization and permissions**

- `getOrganization`, `GET /api/organizations/current`: the organization the request acts in, as `id`, `name`, `slug` and `createdAt`, for any active member, API key or app token. `updateOrganization` returns the organization as `getOrganization` reads it.
- `getMyPermissions`, `GET /api/access/permissions`, has `orgUserId`, the caller's org user id, next to `orgRole`, `isOwner`, `org` and `content`.
- `createOrganization`, `updateOrganization`, `createPlatformOrganization` and `getPlatformOrganization` declare `createdAt` as a date-time; the value sent is unchanged.
- `@headless-lms/core/schemas` exports `personListItemSchema`, `personDetailSchema`, `peopleQuerySchema`, `peopleSortSchema`, `itemRoleSchema`, `roleHolderListItemSchema`, `roleHoldersQuerySchema`, `roleDetailSchema`, `rolesQuerySchema`, `organizationDetailSchema` and `viewerPermissionsSchema`, with their types in `@headless-lms/core/types`.
