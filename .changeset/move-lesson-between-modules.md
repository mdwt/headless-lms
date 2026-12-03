---
"@headless-lms/core": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
"@headless-lms/adapter-db": minor
---

A lesson can be moved to another module of the same course at a chosen position with `POST /api/activities/{activityId}/move`. It keeps its id, content, comments and learners' progress, and both modules are numbered again without gaps.
