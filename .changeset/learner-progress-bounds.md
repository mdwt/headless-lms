---
"@headless-lms/core": patch
"@headless-lms/server": patch
"@headless-lms/sdk": patch
---

The `listCourseLearners` row schema bounds `progress` to 0–100 and `totalActivities` and `completedActivities` to 0 and up, as `getCourseProgress` does.
