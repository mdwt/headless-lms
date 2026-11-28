---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

Content lists, and the automation, webhook, app and integration lists, follow the one list contract: `page` and `pageSize` (1 to 100, 20 by default), `search`, a `sort` from the list's own set with `-` for descending, and filters named per list. Breaking changes are listed below.

- **Strict queries**: an unknown query parameter or a sort key outside the list's set is a 400, on every list built on the shared list query. Ties break on `id` in the direction of the sort, so a page never repeats or skips a row.
- **Sort sets**: courses and downloads sort by `title`, `slug`, `status`, `category`, `createdAt`, `updatedAt`; communities by `title`, `slug`, `status`, `createdAt`, `updatedAt`; bundles by `name`, `createdAt`, `updatedAt`; events by `startsAt`, `title`; assets by `filename`, `size`, `createdAt`.
- **Removed: content across types** (`listContent`, `GET /api/content`). Search courses, downloads, communities, events and bundles with their own lists.
- **Bundles**: `listBundles` rows no longer carry `items`. `listBundleItems` (and the `list_bundle_items` MCP tool) is paged, in the order the content was added, and each item carries its `type` and `title`.
- **Course outline** (`getCourseOutline`, `GET /api/courses/:courseId/outline`, replaces `listActivityOutline` and `GET /api/courses/:courseId/activity-outline`): the course's modules in order, each with its activities in order, each activity with only the settings keys asked for. Settings that are not an object read as `null` (they read as `{}` before). Activities are ordered by module position, then by position in the module; before, they were ordered by module id. The query takes `keys` only.
- **Removed: module list** (`listModules`, `GET /api/courses/:courseId/modules`). The course outline carries the modules.
- **Course activities** (`listActivities`): paged, in course order, each with its whole settings and the file links of that page's activities only.
- **One activity**: the read of one activity of a course is now `getCourseActivity` (was `getActivity`); its path and response are unchanged.
- **Automations** (`listAutomations`, `listWebhooks`, `listAutomationRuns`): automations and webhooks are paged, searched by name or URL and description, and sorted by `name` (`url` for webhooks), `createdAt`, `updatedAt`. Runs sort by `startedAt`, `finishedAt`, `status`, with unfinished runs last; runs take no `search`. The `list_automations` MCP tool returns a page.
- **Apps** (`listApps`): paged, searched by name and domain, sorted by `name` or `domain`. The `list_apps` MCP tool returns a page.
- **Integration connections** (`listConnections`): paged, searched by integration id, sorted by `integrationId` or `createdAt`.
