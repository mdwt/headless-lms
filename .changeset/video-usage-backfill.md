---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
---

The daily video usage report fills in what it missed.

- Each run looks back over the six days before the day it is due for. A day for which a host has no report is reported then, with the LMS figures of that run and the provider figures of the day, as long as the host reported an earlier day.
- A report whose provider figures could not be read carries `providerRead: false`. A later run within those seven days reads the provider again, saves the figures and emits a second `asset.usage.reported` for that organization, host and day, with `providerRead: true`.
- Migration `0034_usage_provider_read` adds `provider_read` to `asset_usage_reports`; rows already there count as read.
- `AssetsRepository` has four new methods: `firstUsageDay`, `reportedUsageDays`, `unreadUsage` and `markUsageRead`.
