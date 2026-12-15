---
"@headless-lms/core": patch
"@headless-lms/adapter-db": patch
---

`displayName` trims each name part and treats a blank part as missing, so a name of spaces falls back like an empty one. Post and space subscriptions are written through the unit of work. A library upload refused at finalize because its stored type is not a single content type is discarded with its stored object. The runs of a deleted automation can be listed again.
