---
"@headless-lms/core": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

An organization created with the platform key can have a notification email. Email notifications to the platform account about that organization, such as a post awaiting review or a flagged message, go to that address. Without one, the platform account gets them in the app only.

`POST /api/platform/organizations` takes an optional `notificationEmail`, and `PATCH /api/platform/organizations/{orgId}` sets or clears it. Both platform organization responses carry `notificationEmail`. `OrganizationService` gains `updatePlatformOrganization` and `notificationEmailOf`, which the email channel uses to address each notification.
