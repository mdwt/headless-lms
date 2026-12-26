---
"create-headless-lms": patch
---

Fix uploads and `pnpm typecheck` in new projects. `STORAGE_BUCKET` is now a valid bucket name for every project name, such as `my-lms` where it was `my_lms`, and `src/config.ts` sets the fields that `ContainerConfig` requires.

In a project created earlier, change `STORAGE_BUCKET` in `.env` if it contains `_`, and add `deliveryExpirySeconds: parseDeliveryExpiry()`, `memberImageMaxBytes: parseMemberImageMaxBytes()` and `memberFileMaxBytes: parseMemberFileMaxBytes()` to the object that `loadContainerConfig` returns in `src/config.ts`.
