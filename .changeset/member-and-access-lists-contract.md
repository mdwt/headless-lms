---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/adapter-auth": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

The lesson comment read, and the role, API key and connected app lists, follow the list contract. Breaking changes are listed below.

- **Lesson comments** (`listActivityComments`): paged like a post's comments: `page` and `pageSize`, by top-level comment, oldest first; each page carries its top-level comments and all of their replies, and `total` counts top-level comments. The response is `{ rows, total, page, pageSize }`; `config` and `comments` are gone. The activity's comment settings are their own read, `getActivityCommentSettings` (`GET /api/member/activities/:activityId/comment-settings`). The list takes `search`, which keeps the top-level comments whose text, or the text of a reply you can read, matches (a removed comment never matches), and `sort` from `createdAt` (the default, oldest first) and `-createdAt`. An unknown query parameter or sort key is a 400.
- **Roles** (`listRoles`): paged, searched by name and description, filtered by `level` (`org`, `course`, `download`, `community`, `event`), `team` and `givable`, sorted by `name` or `holders`. Without `sort`, the deployment's roles come first in the deployment's order, then the roles the organization added, in the order they were added. Holders are counted for the roles on the page only. The `list_roles` MCP tool takes the same query and returns the page.
- **A person's roles** (`listPersonRoles`): paged in the database, their org role first, then their roles on content in the order they were given. The `list_person_roles` MCP tool takes `page` and `pageSize` and returns the page. The role writes (`setOrgRole`, `assignRole`, `unassignRole`) still return the person's roles as a list.
- **API keys** (`listApiKeys`): paged in the database, searched by name, sorted by `name`, `createdAt`, `lastUsedAt`, `expiresAt` (default `-createdAt`).
- **Roles for an API key** (`listApiKeyRoles`): paged, searched by name and description, sorted by `name`.
- **Connected apps** (`listConnectedApps`): paged in the database, searched by app name, sorted by `name` or `connectedAt` (default `-connectedAt`).
- **MCP**: `get_course_outline` replaces `list_modules`: a course's modules in order, each with its activities and the settings keys asked for.
- **Ports**: `DiscussionRepository.listCommentsByActivity` becomes `listCommentThreadsByActivity` (paged threads), and `PostThreadsQuery` is renamed `CommentThreadsQuery`; `DiscussionService.activityComments` takes a page query and returns a page, and `activityCommentSettings` is new; `ActivityComments` is no longer exported. `OrganizationService.listRoles`, `listApiKeyRoles`, `listApiKeys`, `listConnectedApps`, `listAssignments` and `listAssignmentsOn` take a query and return a page. `OrganizationsRepository.holderCounts` takes the role keys to count, and `assignmentPageOf` is new. `ApiKeys.list` and `ApiKeys.listConnectedApps` take a query and return a page.
