---
"@headless-lms/server": patch
"@headless-lms/sdk": patch
---

Fixes found by the end-to-end verification of the people, access, assets, automations, integrations and member routes.

- `listEntitlements` declares its 404, answered when `contentId` names an item of a type the caller holds no people permission for.
