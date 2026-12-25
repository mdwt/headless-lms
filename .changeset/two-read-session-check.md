---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/adapter-auth": minor
"@headless-lms/server": patch
---

A signed-in request makes two database reads before its own work, where it made six on an app's domain and four elsewhere. Nothing is cached: a sign-out, a removed person and a changed role apply on the next request, as before.

- Better Auth's joins are on, so a session comes with its user in one query. `BetterAuth` and `createAuth` need a `db` with its `$client`, which `createDb` and Drizzle's own `drizzle()` return.
- `OrganizationsRepository.callerFacts` takes the account id and the request's domain, and answers the person, the organization, their roles and the domain's app in one query.
- Migration 0035 adds seven indexes to the auth tables: `user_id` on `ba_session`, `ba_account` and `ba_member`, `organization_id` on `ba_member` and `ba_invitation`, `email` on `ba_invitation`, and `identifier` on `ba_verification`.
