---
"@headless-lms/core": patch
"@headless-lms/server": patch
"@headless-lms/sdk": patch
"@headless-lms/adapter-db": patch
---

An author can delete their own draft or scheduled post through the remove endpoint. It is deleted for good, its scheduled publish is cancelled, no event is emitted and the endpoint answers 204. Removing a published or pending post is unchanged.
