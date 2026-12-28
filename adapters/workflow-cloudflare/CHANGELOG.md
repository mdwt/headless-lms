# @headless-lms/adapter-workflow-cloudflare

## 0.1.6

### Patch Changes

- Updated dependencies [[`eed1bab`](https://github.com/mdwt/headless-lms/commit/eed1bab1ad7d02bd049014a2506ea8efbfda4bbc), [`0f916e1`](https://github.com/mdwt/headless-lms/commit/0f916e1aea96e84728aa63e26aecc961a675f919), [`ee95bea`](https://github.com/mdwt/headless-lms/commit/ee95bea506f34e5b133bac0eb67044db0a408ef7), [`93a725c`](https://github.com/mdwt/headless-lms/commit/93a725cf42361a564a00faba786172520a2d9c30), [`a982582`](https://github.com/mdwt/headless-lms/commit/a9825825de7840ad249f64d857cd46b7f8e3f7a7), [`74ad521`](https://github.com/mdwt/headless-lms/commit/74ad52187e1a0619b4ac16fdee5bc77effeb1c10), [`31fcea7`](https://github.com/mdwt/headless-lms/commit/31fcea754a5ebdb76d18be56f3695c24248a3a3d), [`a79cf43`](https://github.com/mdwt/headless-lms/commit/a79cf433f93b51eff7198b5f3ebb8bba935cf949)]:
  - @headless-lms/core@0.28.0

## 0.1.5

### Patch Changes

- Updated dependencies [[`25cd4a6`](https://github.com/mdwt/headless-lms/commit/25cd4a6b8dc896a2b44448854ddd6e5b1474506a), [`4b7aefc`](https://github.com/mdwt/headless-lms/commit/4b7aefc55efc2c2d59b12ae40da2313fde1001cd)]:
  - @headless-lms/core@0.27.0

## 0.1.4

### Patch Changes

- Updated dependencies [[`4fb40a3`](https://github.com/mdwt/headless-lms/commit/4fb40a38e40875d878a9eedc3571050e4fd3ca37), [`4fb40a3`](https://github.com/mdwt/headless-lms/commit/4fb40a38e40875d878a9eedc3571050e4fd3ca37), [`4fb40a3`](https://github.com/mdwt/headless-lms/commit/4fb40a38e40875d878a9eedc3571050e4fd3ca37)]:
  - @headless-lms/core@0.26.0

## 0.1.3

### Patch Changes

- Updated dependencies [[`b93ddbe`](https://github.com/mdwt/headless-lms/commit/b93ddbea003201872142774a911e22b878ca9777), [`0891d59`](https://github.com/mdwt/headless-lms/commit/0891d5963e733509f2fe51f8d28c5a8e3e982de1)]:
  - @headless-lms/core@0.25.0

## 0.1.2

### Patch Changes

- Updated dependencies [[`4944482`](https://github.com/mdwt/headless-lms/commit/494448211606ed555b57bfceb5c3e5446e070286), [`ac8a1ef`](https://github.com/mdwt/headless-lms/commit/ac8a1ef8abe9bd48ac9a52a69a061acf121488f8), [`79cda5c`](https://github.com/mdwt/headless-lms/commit/79cda5c5898257d2e2ca33c68bcd697152f84fab), [`ac8acb5`](https://github.com/mdwt/headless-lms/commit/ac8acb510faa916eee0617da9a801bf7e00c7702)]:
  - @headless-lms/core@0.24.0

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
