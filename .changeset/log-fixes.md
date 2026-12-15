---
"@headless-lms/adapter-defaults": patch
"@headless-lms/adapter-workflow-hatchet": patch
---

Logs show a `Date` as its ISO string, a `URL` as its address, a `Map` or `Set` by its entries and a buffer as its byte count, where they used to become `{}` or one field per byte. `authorization`, `cookie`, `token` and `password` are redacted from logged meta, headers and better-auth details. The Hatchet SDK logger throttles only real connection failures and keeps at most 100 throttled messages.
