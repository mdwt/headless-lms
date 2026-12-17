---
"@headless-lms/adapter-defaults": patch
"@headless-lms/adapter-workflow-hatchet": patch
---

Logs show a `Date` as its ISO string, a `URL` as its address, a `Map` or `Set` by its entries and a buffer as its byte count, where they used to become `{}` or one field per byte. Credentials are redacted from logged meta, headers and better-auth details: `authorization`, `cookie`, `set-cookie`, `x-api-key`, `apiKey`, `token`, `accessToken`, `refreshToken`, `idToken`, `password` and `clientSecret`. The Hatchet SDK logger throttles only connection failures and reconnect notices, treats messages that differ only in numbers as one, and keeps at most 100 throttled messages.
