---
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

Every POST, PUT, PATCH and DELETE operation now declares the two refusals the server sends before the route runs: 413 `payload_too_large` when the request body is larger than 1 MiB, and 415 `unsupported_media_type` when the body is in a content type the API does not read (send `application/json`). Both use the standard error body `{ error, message?, requestId? }`. The SDK's response types for these operations include both statuses.
