---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

`GET /api/member/progress/summary` (`getMemberProgressSummary`) returns the caller's own course totals: `total`, the published courses an active grant opens to them, directly or through a bundle, and of those `notStarted`, `inProgress` and `completed`. Each figure matches the `total` of the course list filtered by that `progress` state.
