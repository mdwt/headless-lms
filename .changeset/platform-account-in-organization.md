---
"@headless-lms/core": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
"@headless-lms/adapter-db": minor
---

Creating an organization with the platform key takes `platformAccount`: the first name, last name and email the platform account has in that organization. Inside the organization the platform account is shown by that name wherever a person is named, such as the people list, post and comment authors, chats, notifications and emails, and its emails about the organization go to that address. `PATCH /api/platform/organizations/{orgId}` changes it. `notificationEmail` is removed.
