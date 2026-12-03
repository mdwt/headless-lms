---
"@headless-lms/server": patch
"@headless-lms/sdk": patch
"@headless-lms/adapter-db": patch
---

Sorting people by `joinedAt` puts invited people after everyone else in both directions, ordered among themselves by when they were invited in the same direction. Invited people without a pending invite come last.
