---
"@headless-lms/server": patch
"@headless-lms/sdk": patch
---

The description of `getCommunity` no longer names a `member` field; the community read returns `memberCount` and `spaceCount`, and has had no `member` field since it was dropped.
