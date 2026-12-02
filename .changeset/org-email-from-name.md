---
"@headless-lms/core": minor
"@headless-lms/adapter-email-resend": patch
"@headless-lms/adapter-email-ses": patch
---

An email sent for an organization goes out under that organization's name, at the installation's sender address. An email sent outside an organization keeps the configured sender.

`EmailMessage` takes an optional `fromName`. The mailer sets it to the organization name when the send is for an organization. `emailFrom` and `emailAddress` in `@headless-lms/core/shared/mailer` build the From value from the configured sender and that name; the Resend and SES adapters use them.
