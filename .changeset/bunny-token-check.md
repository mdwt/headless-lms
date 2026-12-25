---
"@headless-lms/adapter-video-bunny": minor
---

`BunnyStreamVideoHost` has a `check`, which `auditVideoHosts()` runs at startup. It asks the pull zone for a playlist with no token, and fails unless the pull zone refuses it with 403, so an installation whose pull zone has token authentication off no longer starts. A pull zone that cannot be reached, or answers with a server error three times, also fails the check. The check cannot read the library's encoding settings: Keep original files, MP4 Fallback and Early-Play are not checked.
