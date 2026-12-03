---
"@headless-lms/core": patch
"@headless-lms/adapter-email-templates": patch
---

The `emailVerification` email template is removed. Every account is created verified, so nothing sends it. It is gone from `EmailTemplateParams`, the template catalog and the React Email templates, and an automation's `sendEmail` action can no longer name it.
