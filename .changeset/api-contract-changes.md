---
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

API contract changes that earlier patch releases made, and the fixes that follow them:

- A `POST`, `PUT`, `PATCH` or `DELETE` that carries the session cookie, `/api/auth/*` included, answers `403` unless its `Origin`, or else its `Referer`, is an origin in `CLIENT_ORIGIN` or the domain of a registered app. A request with an API key is not checked. A server-side frontend that forwards the session cookie must send the visitor's domain as `Origin`. An `Origin` of `null` is refused rather than read from the `Referer`. ([#226](https://github.com/mdwt/headless-lms/pull/226))
- The platform routes check the platform key before validating the request, so a request without it answers `401` even when its body or query is invalid. ([#226](https://github.com/mdwt/headless-lms/pull/226))
- The session cookie cache is gone: every request reads the session from the database, so a sign-out or a change of organization applies from the next request. `get-session?disableCookieCache=true` is no longer needed after creating an organization or accepting an invite. ([#226](https://github.com/mdwt/headless-lms/pull/226))
- Every list refuses a query parameter it does not declare with `400`, where it used to ignore it. ([#210](https://github.com/mdwt/headless-lms/pull/210))
- Invalid writes answer `400` or `404` where they used to answer `500` or succeed: an unparsable or oversized webhook URL, a workflow name over 200 characters, a webhook description over 1000, a module title over 200, an organization name over 100, a grant whose `expiresAt` is in the past, and an upload whose stored type is not a single content type answer `400`; revoking a connected app you have no connection to answers `404`. A repeated content type on an upload is stored once. Creating a post no longer needs `topicId`, `coverAssetId` and `scheduledAt`. ([#227](https://github.com/mdwt/headless-lms/pull/227))
- Approving a comment that is not awaiting review answers `409`, and the approve route now declares it. ([#227](https://github.com/mdwt/headless-lms/pull/227))
- `GET /api/automations/{automationId}/runs` lists the runs of a deleted workflow or webhook, and answers `404` only when the organization has neither the automation nor any run of it. Since [#227](https://github.com/mdwt/headless-lms/pull/227) it answered `404` once the automation was deleted.
- The module title limit applies to the MCP `create_module` and `update_module` tools as well as the HTTP routes, and the organization name limit now lives in the shared schema. A library upload refused at finalize is removed along with its pending asset, so the client asks for a new upload.
- Every response carries `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` and `X-Frame-Options: DENY`. ([#226](https://github.com/mdwt/headless-lms/pull/226))
