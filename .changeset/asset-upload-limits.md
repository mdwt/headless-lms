---
"@headless-lms/server": minor
---

`POST /api/assets` takes at most 120 requests a minute from one member of an organization, and `POST /api/assets/:assetId/confirm` at most 300. Beyond that the API answers 429 with `Retry-After`. The counts are kept in the memory of each API process.
