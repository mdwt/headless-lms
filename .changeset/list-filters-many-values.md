---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

List filters that had one value take several, and a row is kept when it matches any of them. Repeat the parameter or separate the values with commas.

- `listCourses`, `GET /api/courses`: `status` and `category`.
- `listDownloads`, `GET /api/downloads`: `status` and `category`.
- `listCommunities`, `GET /api/communities`: `status`.
- `listEvents`, `GET /api/events`: `status` and `when` (`upcoming` and `past` together keep every event).
- `listEntitlements`, `GET /api/entitlements`: `status` and `source`.
- `listAutomationRuns`, `GET /api/automations/{automationId}/runs`: `status`.

`category` is split only on repeated parameters, because a category can hold a comma. The query types `ListCoursesQuery`, `ListDownloadsQuery`, `CommunitiesQuery`, `EventsQuery`, `EntitlementsQuery` and `AutomationRunsQuery` carry these filters as arrays.
