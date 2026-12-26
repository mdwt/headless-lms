---
"@headless-lms/adapter-auth": patch
---

Reading a session no longer runs into the rate limit for a signed-in person. `GET /api/auth/get-session`, `/list-sessions`, `/organization/list` and `/organization/get-active-member` were counted per IP address, so people who share one, such as an office or a school, used up one count together and were refused. A request with a session cookie the API signed is no longer counted on these four routes. Requests without one are limited as before, and so is signing in.
