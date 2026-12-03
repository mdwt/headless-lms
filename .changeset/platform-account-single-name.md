---
"@headless-lms/core": patch
"@headless-lms/server": patch
"@headless-lms/sdk": patch
"@headless-lms/adapter-db": patch
---

`platformAccount.lastName` is optional and can be null when the platform account is a business with a single name; it is then shown by its first name alone wherever a person is named, and responses return `lastName: null`. `GET /api/platform/organizations?slug=` returns `platformAccount: null` for an organization created before `platformAccount` was recorded, where it used to fail, and the platform account shows under its own name there.
