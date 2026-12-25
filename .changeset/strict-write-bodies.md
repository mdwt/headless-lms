---
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

A write answers `400` when its body has a field the route does not declare, where it used to drop the field and store the rest. The message names the field, such as `body: has an unknown field "hosts"`. The OpenAPI document marks every request body with `additionalProperties: false`.
