---
"@headless-lms/adapter-auth": patch
---

A request the auth provider refuses with a 4xx, such as an invalid API key, is logged at info instead of error. Every request with a wrong key wrote an error line with a stack trace.
