---
"@headless-lms/adapter-db": patch
"@headless-lms/adapter-defaults": patch
"@headless-lms/server": patch
"@headless-lms/sdk": patch
---

Input, error and logging fixes found while verifying the discussion and community endpoints.

- A NUL character (U+0000) in a path parameter, a query parameter or the body answers 400 `validation`, naming the parameter (`body.title: must not contain the NUL character`). It used to reach the database and answer 500.
- A URL with a malformed percent-encoding, or a path parameter longer than 100 characters, answers 400 `invalid_url` in the API's error shape with the `x-request-id` header, and the refusal is logged. It used to answer Fastify's own body (400, or 414 for a long parameter) with no request id and no log line.
- `getCommunityAnalytics` `activeMembers` no longer counts the posts, comments and messages of people removed from the organization as one more member.
- A failed read is logged as a `DbQueryError` with the SQL and the database message, without the bind parameters, as a failed write already was.
- Request log lines carry `reqId` once.
- The descriptions of `inviteSpaceMember`, `addSpaceMember`, `approveSpaceRequest`, `declineSpaceRequest` and `removeSpaceMember` say they answer 404 for a `by_invite` space the caller cannot open. The flag reason of `flagPost` and `flagMessage` reads "Why it needs a moderator."
