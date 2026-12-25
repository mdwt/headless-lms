---
"@headless-lms/adapter-workflow-cloudflare": minor
"@headless-lms/core": minor
"@headless-lms/server": minor
---

Cloudflare Workflows as an alternative to Hatchet for automations, webhook and notification deliveries, organizations' schedules and scheduled jobs. The new package `@headless-lms/adapter-workflow-cloudflare` has two entry points: `/server` is the engine for the API, and `/worker` is the Worker that runs on Cloudflare.

- `AutomationEngine` has an optional method, `handleCallback`, for an engine that runs outside the API's process. `buildServer` adds `POST /api/automation-engine/callbacks` when the engine has it.
- The repository's API picks the engine with `WORKFLOW_ADAPTER`: `hatchet`, the default, or `cloudflare`.
