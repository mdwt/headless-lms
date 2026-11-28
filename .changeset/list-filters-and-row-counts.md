---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

More filters and per-row counts on lists.

- **Workflows** (`listAutomations`): filter by `enabled` (`true` or `false`) and by `trigger` (only automations with that trigger), and sort by `trigger` (the first trigger) and `steps` (the number of actions), as well as `name`, `createdAt` and `updatedAt`. Filtered and sorted in the database. The `list_automations` MCP tool takes the same inputs.
- **Webhooks** (`listWebhooks`): filter by `enabled` and by `event` (only webhooks sent for that event), and sort by `events` (the number of events), as well as `url`, `createdAt` and `updatedAt`.
- **Bundles** (`listBundles`): each row carries `itemCount`, the number of products in the bundle, counted in the same query.
- **Moderation items** (`listCommunityModerationItems`, `listMemberModerationItems`): a flagged message's `chat` carries `memberCount`, the people in the chat who have not left it.
- **Roles** (`listRoles`): the `level` filter accepts every level (`org`, `course`, `download`, `community`, `event`) in the published API description; before, the description listed `org` only.
- **Community summary** (`getCommunitySummary`): carries `spaces`, the number of spaces in the community, and is readable with `communities:read` or `communities:moderate`. `moderation` is null unless the caller holds `communities:moderate` and is a member of the community (before, such a caller got 403 or 404). New repository method `ContentRepository.countSpaces` and service method `ContentService.countSpaces`; `ModerationServiceImpl` takes a `spaces` counter.
- **Download summary** (`getDownloadSummary`): carries `files` (ready files) and `size` (their total size in bytes) with `downloads:read` on the download, next to `people` with `access:read`; a part the caller cannot read is null, and the read answers 403 only with neither permission. New repository method `AdminReportRepository.downloadFileTotals`.
- **Several values per filter**: these filters take one value or a comma-separated list of several and keep rows matching any of them (spaces around commas are ignored, repeats dropped, at most 50 values): `status` and `category` on `listCourses` and `listDownloads`; `status` on `listCommunities`, `listEvents` and `listAutomationRuns`; `status` and `source` on `listEntitlements`; `roleKey` and `status` on `listTeam`; `trigger` on `listAutomations`; `event` on `listWebhooks`. A single value works as before. In the core query types these filters are arrays (`status: CourseStatus[]` and so on; `TeamScope` has `roleKeys` and `statuses`). `enabled` stays one value.
