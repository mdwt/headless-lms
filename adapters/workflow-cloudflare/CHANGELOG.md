# @headless-lms/adapter-workflow-cloudflare

## 0.1.1

### Patch Changes

- Updated dependencies [[`eba96ab`](https://github.com/mdwt/headless-lms/commit/eba96abd4b4506b8400db92a5bd224d6c4c44d61)]:
  - @headless-lms/core@0.23.0

## 0.1.0

### Minor Changes

- [#245](https://github.com/mdwt/headless-lms/pull/245) [`d0b6be2`](https://github.com/mdwt/headless-lms/commit/d0b6be2c33a148c8063c513619f74797ca484ff1) Thanks [@mdwt](https://github.com/mdwt)! - Cloudflare Workflows as an alternative to Hatchet for automations, webhook and notification deliveries, organizations' schedules and scheduled jobs. The new package `@headless-lms/adapter-workflow-cloudflare` has two entry points: `/server` is the engine for the API, and `/worker` is the Worker that runs on Cloudflare.

  - `AutomationEngine` has an optional method, `handleCallback`, for an engine that runs outside the API's process. `buildServer` adds `POST /api/automation-engine/callbacks` when the engine has it.
  - The repository's API picks the engine with `WORKFLOW_ADAPTER`: `hatchet`, the default, or `cloudflare`.

### Patch Changes

- [#247](https://github.com/mdwt/headless-lms/pull/247) [`dc0c5c2`](https://github.com/mdwt/headless-lms/commit/dc0c5c2a2d844d2be44198199429149f099f8be1) Thanks [@mdwt](https://github.com/mdwt)! - The npm page of each provider package links to its setup guide on headless-lms.dev and carries keywords.

- Updated dependencies [[`d0b6be2`](https://github.com/mdwt/headless-lms/commit/d0b6be2c33a148c8063c513619f74797ca484ff1)]:
  - @headless-lms/core@0.22.0
