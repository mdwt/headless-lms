---
"@headless-lms/sdk": patch
---

The SDK and its OpenAPI document are generated again from the API. `createPost` takes `topicId`, `coverAssetId` and `scheduledAt` as optional. The document carries the length limits the API enforces: an organization name of at most 100 characters, a module title and an automation name of at most 200, and a webhook description of at most 1000. A webhook `url` is no longer marked `format: uri`; the API checks it itself. `listAutomationRuns` and `revokeConnectedApp` document their 404.
