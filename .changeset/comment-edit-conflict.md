---
"@headless-lms/core": patch
"@headless-lms/server": patch
"@headless-lms/sdk": patch
---

Editing a comment that is removed, restored or approved between the load and the write answers `409` and leaves the comment as the other write saved it, where the edit used to be stored and announced. The edit route declares the `409`.
