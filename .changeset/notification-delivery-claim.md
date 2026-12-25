---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/adapter-email-resend": patch
---

A notification delivery is claimed before the provider is called, so a retry after the provider accepted no longer sends the same notification again.

- `AutomationsRepository` has a new method, `claimDelivery`, which moves a delivery from `pending` to the new status `sending` and answers `false` when another attempt holds it. A repository of your own has to add it.
- `NotificationChannel.deliver` gets `{ idempotencyKey }`, the delivery's id, as a third argument, and `EmailMessage` carries it. The Resend adapter sends it as `Idempotency-Key`.
- An attempt that finds a delivery in `sending` marks it sent without calling the provider.
