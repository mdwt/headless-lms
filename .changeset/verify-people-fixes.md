---
"@headless-lms/adapter-defaults": patch
"@headless-lms/core": patch
"@headless-lms/server": patch
"@headless-lms/sdk": patch
---

Fixes found by the end-to-end verification of the people, access, assets, automations, integrations and member routes.

- `listEntitlements` declares its 404, answered when `contentId` names an item of a type the caller holds no people permission for.
- A path parameter longer than 100 characters, or a URL that cannot be decoded, is answered with 400 `invalid_url` in the error shape every other refusal has, carries `x-request-id` and is logged as a refusal. It was answered with a 414 or 400 body carrying the web framework's own error code, and was not logged.
- `resetRole` answers 404 for a key the organization has no role with, as its description says; it answered 409 "Only a deployment role can be reset".
- `listPeople`, `listEntitlements`, `listEnrollmentSeries`, `listAutomations`, `listAutomationRuns`, `listWebhooks`, `listAssets`, `getPlatformOrganization` and `resendInvite` answer 400 for a query parameter they do not declare, as the notification list already did. A misspelt filter was ignored and the unfiltered list returned.
- The `people:read` description names what it opens on the people reads: each person's grant count, average course progress and last activity, the exact `email` lookup, the `withoutAccessTo` filter and a person's progress across courses.
- Each log line of a request carries `reqId` once. Lines logged through the request's own logger carried it twice, as two keys of one JSON object.
- `createOrganization` returns the organization as `getOrganization` reads it; its `createdAt` was the authentication record's, a few milliseconds off.
- The `createOrganization` and `acceptInvite` descriptions say that the session cookie's five-minute cache still names the previous organization, and how to refresh it.
- `invokeConnectionAction` answers 400 `invalid_input`, naming the fields, when the input does not fit the action's input schema; it answered 502 as if the integration's service had failed. A failure of the integration's service is 502 `action_failed`, which the spec now declares and describes.
- `markMemberNotificationRead` and `markAllMemberNotificationsRead` log each read mark at info; the first logged nothing and the second only at debug.
