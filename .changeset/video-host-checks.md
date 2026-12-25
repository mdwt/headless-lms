---
"@headless-lms/core": minor
"@headless-lms/adapter-video-bunny": minor
"@headless-lms/adapter-video-cloudflare": minor
"@headless-lms/adapter-video-mux": minor
---

Cloudflare Stream, Mux and Bunny Stream check their configuration at startup, as AWS MediaConvert already did.

- `VideoHost.check` may resolve with `{ unchecked }`, the questions it could not ask. `auditVideoHosts()` logs each as a warning and goes on; a check that throws still stops startup.
- Cloudflare Stream lists the account's signing keys. It fails when Cloudflare refuses the account id or the API token, or when no key has the id in `signingKeyId`.
- Mux lists one asset and reads the signing key. It fails when Mux refuses the access token or answers that the key does not exist. A token without System read permission leaves the key unchecked.
- Bunny Stream lists one video, then asks the pull zone for a playlist with no token and for a signed link to a file that does not exist. It fails when Bunny refuses the library id or the API key, or when the pull zone answers a link with no token with anything other than 403, so an installation whose pull zone has token authentication off no longer starts. A 403 to the signed link is logged as a warning about the token key.
- A provider that does not answer, or answers with a server error or 429, three times leaves its question unchecked, and startup goes on.
- None of these checks can show that the private signing key belongs to its id, and Bunny's encoding settings (Keep original files, MP4 Fallback, Early-Play) are not checked.
