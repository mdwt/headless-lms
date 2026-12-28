---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

Each row of a course's learners, `listCourseLearners`, carries `contentId` and `bundleId` of the grant it shows, so a caller can revoke or reinstate that grant with `revokeEntitlement` and `grantEntitlement`. `contentId` is null when the grant is to a bundle that holds the course, and `bundleId` is null when it is to the course itself.
