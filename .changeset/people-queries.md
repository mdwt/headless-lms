---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

The people of an organization are one resource, read through queries.

- **One people list.** `GET /api/organizations/people` (`listPeople`, was `listTeam`) returns every person of the organization, invited people included, in one shape: `id`, `firstName`, `lastName`, `email`, `image`, `status`, `joinedAt`, `invitedAt`, `orgRole`, `isOwner`, `items`, `entitlementCount`, `avgProgress` and `lastActiveAt`. It takes `search`, `status`, `orgRole`, `team`, `withoutAccessTo`, `sort`, `page` and `pageSize`. `status` and `orgRole` take several values, repeated or separated by commas. `orgRole` filters on the org role only, `member` included. `team=true` keeps the people the old list returned.
- **One person.** `GET /api/organizations/people/:orgUserId` (`getPerson`) returns the same shape for one person, and 404 for an id the organization does not have.
- **Role holders are paged.** `GET /api/organizations/content/:contentId/roles` (`listRoleHolders`, was `listRolesOn`) takes `page` and `pageSize` and returns a page instead of an array.
- **Removed.** `GET /api/students` (`listStudents`), `GET /api/students/:id` (`getStudent`) and `GET /api/organizations/people/:orgUserId/roles` (`listPersonRoles`). Read students with `listPeople` and `orgRole=member`, and one person's roles with `getPerson`.
- **Role changes return the person.** `setOrgRole`, `assignRole` and `unassignRole` return the person as `getPerson` does, in place of the list of their assignments.
- **`image` is the photo the person set.** It is the public URL of their profile photo, or null. It was read from the sign-in provider's account before.
- **`joinedAt` is null for an invited person**, and dates on a person are date-times.
- **`holders` on a role has one definition.** It counts the people who hold the role as their org role, on their pending invite or on a content item, each once, in the role list, the role detail and the answers to `createRole`, `updateRole` and `resetRole`. Member is counted.
- **MCP.** `list_people` and `get_person` replace `list_students`, `list_team` and `list_person_roles`. `invite_student` is removed; use `invite_person`. `list_roles_on_content` is paged and returns each holder's name and email. `set_org_role`, `assign_role` and `unassign_role` return the person.

For code built on the packages:

- `@headless-lms/core/shared/queries` exports `QueryScope`, `QueryAccess`, `GuardedQueries` and `guardQueries`. `@headless-lms/core/organizations` exports `OrganizationsQueries`, `organizationsQueryAccess`, `OrgRoleSet` and `orgRoleSet`.
- `@headless-lms/adapter-db` exports `QueryDb` and `DrizzleOrganizationsQueries`. `DrizzleOrganizationsRepository` no longer has `findTeam`, `holdersOn` and `holderCounts`, and `DrizzleAdminRepository` no longer has `listStudents`, `getStudent` and `listTeamInviteEmails`.
- The server's container has `queries.organizations`.
- `OrganizationService` no longer has `listRoles`, `getRole`, `listTeam`, `listAssignments` and `listAssignmentsOn`. `updateRole`, `resetRole`, `setOrgRole`, `assignRole` and `unassignRole` return nothing, and `createRole` returns the new role's key. `findRole(orgId, key)` returns a role of the organization or null. `OrganizationServiceParams` takes `fileUrls`, and `GrantReader` and `ContentItemReader` are reduced to `holdsAnyGrant` and `contentTypeOf`.
- `AdminReportService` no longer has `listStudents` and `getStudent`.
- `UserDetails` from identity no longer has `image`, and identity's repository no longer reads the sign-in provider's tables.
