---
"@headless-lms/adapter-auth": patch
---

A request with an API key no longer writes to the key's row twice. The key is looked up with one read, and its last use is recorded at most once a minute, without holding up the request. `lastUsedAt` can therefore be up to a minute behind. A revoked, disabled or expired key is still refused on its next request.
