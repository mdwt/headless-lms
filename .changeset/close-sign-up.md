---
"@headless-lms/core": minor
"@headless-lms/server": minor
"@headless-lms/adapter-auth": minor
"@headless-lms/sdk": minor
"create-headless-lms": minor
---

An installation can close sign-up and organization creation. Both stay open unless you turn them off.

- **`openSignUp: false`** on the container configuration lets only a person with an open invite sign up, with the address the invite is for. Anyone else gets `403` with the code `SIGN_UP_BY_INVITATION`. The check is made when an account is created, so it covers every way to sign up. Accounts the server creates itself, such as the platform account, are not affected.
- **`openOrganizationCreation: false`** makes `POST /api/organizations` answer `403`. The platform key still creates organizations.
- The API in the repository and a new project read them from `OPEN_SIGN_UP` and `OPEN_ORGANIZATION_CREATION`, each `on` or `off`. In an existing project, add the two to your own `src/config.ts`.
- `createOrganization` declares the `403` in the OpenAPI document and the SDK.
- **Auth adapter:** `CreateAuthOptions` takes `openOrganizationCreation`, and `hooks` takes `maySignUp`, which is asked before an account is created for a request.
