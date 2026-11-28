---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

People and access lists follow the list contract: one set of sort keys, unknown keys refused, the person nested on rows about something else, and counts on summary reads instead of on lists.

- **Sort keys**: every people list sorts by `name` (never `firstName` or `lastName`) and `email`, plus its own fields. People without a name sort last in both directions, and ties break on id in the sort's direction. An unknown sort key, or any unknown query parameter, is a 400.
  - listStudents: `name` (default), `email`, `joinedAt`, `lastActivityAt`, `avgProgress`, `entitlementCount`.
  - listCourseLearners: `name` (default), `email`, `grantedAt`, `lastActivityAt`, `progress`.
  - listEntitlements: `grantedAt`, `expiresAt`, `status`, `source`, `name`, `email`, `title` (default `-grantedAt`). `contentTitle`, `firstName` and `lastName` are gone.
  - listTeam: `name` (default), `email`, `role`, `status`, `joinedAt`, `invitedAt` (people with no pending invite last).
  - listCommunityMembers: `name` (default), `email`.
  - listRolesOn: `name` (default), `email`, `role`.
  - listEventAttendees: `grantedAt` (default), `name`, `email`.
- **Student rows**: `lastActiveAt` is renamed `lastActivityAt` on listStudents and getStudent, the same name as on course learners.
- **Counts move to summaries**: listCourseLearners no longer returns `counts`. New `GET /api/courses/:courseId/summary` (getCourseSummary) returns the learners per grant status (`active`, `expired`, `revoked`, with `progress:read` on the course) and the comments per status (`pending`, `published`, `removed`, `reported`, with `courses:moderate` on the course); a part the caller cannot read is null. getCourseAnalytics no longer returns `enrolled`, which is `learners.active` on the summary. New `GET /api/downloads/:downloadId/summary` (getDownloadSummary) returns `people`, the people with active access to the download directly or through a bundle, with `access:read`, and `files` and `size`, its ready files and their total size in bytes, with `downloads:read` on it; a part the caller cannot read is null, and the read is a 403 only with neither permission. MCP gains `get_course_summary` and `get_download_summary`.
- **Grants**: listEntitlements rows nest the holder as `person` (`id`, `firstName`, `lastName`, `email`, `image`) instead of `firstName`, `lastName` and `email` on the row. `target` is `{ type, id, title }`; `title` is null when the caller cannot read that product or bundle, and such products sort last by `title` and are not matched by a title search. A grant whose target no longer exists is left out instead of shown as a bundle with no title.
- **Role holders**: listRolesOn is paged (`page`, `pageSize`, `search`, `sort`) and returns `{ rows, total, page, pageSize }`. Each row nests the holder as `person` and drops `orgUserId`; `communityMember` is renamed `hasCommunityAccess`. MCP `list_roles_on_content` returns the same page.
- **Event attendees**: the admin list (listEventAttendees) returns `{ person, source, grantedAt }` rows, with the person's email, and takes `search` and `sort`.
- **Item titles**: the title of an item someone holds a role on, on student and team rows, is null when the caller cannot read the item.
- **Published lessons**: course learners, course analytics, students and student analytics count a lesson as published unless its settings say `"published": false`, as progress does. A lesson whose `published` holds anything else, such as `"false"` as text or `"draft"`, counts as published and no longer makes these reads fail.
- **Team**: listTeam pages, filters and sorts in the database and no longer reads every invited person in the organization; only pending invites with a team role are read to find invited team members. Each row's `orgRole` carries `team`, whether that org role is a team role.
- **Grant candidates**: listStudents with `withoutAccessTo` needs `access:read` as well as `people:read`, and answers 404 when the product does not exist. listCommunityMembers' `notInSpace` answers 404 when the space is not in the community in the path.
- **Repository ports**: `AdminReportRepository` gains `courseLearnerCounts`, `downloadAccessCount` and `spaceInCommunity`, `courseLearners` returns a plain page, `listStudents` returns null for an unknown `withoutAccessTo` product, and `eventAttendees` takes search and sort. `AdminReportService` gains `courseSummary` and `downloadSummary`, and `courseLearners` returns a plain page; `CourseLearnersPage` is no longer exported. `AdminReportRepository.downloadFileTotals`, `communitySpaceCount` and `communityAccessCount` are new, and `AdminReportService` gains `communitySummary`. `CourseAnalytics` loses `enrolled`. `OrganizationsRepository.findTeam` returns a page and takes the page, sort and people order (a `TeamScope` whose invited people carry their `invitedAt`); new `findTeamOrgUsers` and `findPendingTeamInvites`. `holdersOn` takes a page query and returns a page; new `holderOrgUsersOn`. `AdminReportServiceImpl` takes a `comments` reader (the discussion service) and a `moderation` reader (`ModerationCountsReader`, the moderation service).
