---
"@headless-lms/adapter-db": minor
---

Migration 0027 renames `organizations.owner_id` to `created_by` in one step and moves its foreign key. The column records who created the organization; the current owner is read from the owner role only, and organization event payloads no longer carry `ownerId`.

Stop every running instance before running this migration. An instance still on the previous release reads and writes `owner_id`, and every one of those statements fails from the moment the column is renamed, so a rolling deploy across this release is not possible.
