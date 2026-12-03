---
"@headless-lms/core": patch
"@headless-lms/adapter-db": patch
"@headless-lms/server": patch
"@headless-lms/sdk": patch
---

A member can report a post, comment or message again once their earlier report was resolved. The new report is kept as its own flag, emits the usual reported event and puts the item back in the moderation queue. A second report while the first is still open changes nothing.
