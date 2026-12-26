---
"@headless-lms/core": minor
"@headless-lms/server": minor
"@headless-lms/adapter-auth": minor
"@headless-lms/sdk": minor
"create-headless-lms": minor
---

An installation can disable sign-up. It stays open unless you turn it off.

- **`disableSignUp: true`** on the container configuration lets only a person with an open invite sign up, with the address the invite is for. Anyone else gets `403` with the code `SIGN_UP_BY_INVITATION`. The check is made when an account is created, so it covers every way to sign up. Accounts the server creates itself, such as the platform account, are not affected.
- With it, `POST /api/organizations` answers `403` as well, and only the platform key creates organizations. `createOrganization` declares the `403` in the OpenAPI document and the SDK.
- The API in the repository and a new project read it from `DISABLE_SIGN_UP`, `true` or `false`. In an existing project, add it to your own `src/config.ts`.
- **`GET /api/installation`** (`Installation.getInstallation()` in the SDK) answers `{ signUpDisabled }`, with no session and no key, so a frontend knows whether to offer sign-up.
- **Auth adapter:** `CreateAuthOptions` takes `disableSignUp`, and `hooks` takes `hasOpenInvite`, which is asked before an account is created for a request.
