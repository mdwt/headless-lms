---
"@headless-lms/server": patch
---

A path parameter over 100 characters and a path with malformed percent-encoding answer 400 `{ "error": "bad_request", "message": … }` with an `x-request-id` header, and the refusal is logged with the request id. They answered 414 and 400 with Fastify's own body (`code` `FST_ERR_MAX_PARAM_LENGTH` or `FST_ERR_BAD_URL`, `statusCode` and the raw path), without a request id or a log line.
