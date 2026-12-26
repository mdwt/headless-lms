---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
---

Changing the end date of a person's access changes only the end date. It used to set `grantedAt` to the time of the change and `source` to whoever made it, so a person who had had access for months read as granted today. `grantedAt` and `source` now change only when access is given, or given again after it ended.

**Core port:** `EntitlementsRepository` has `setExpiry`. An implementation of your own has to add it.
