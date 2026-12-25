---
"@headless-lms/core": patch
---

A notification email gets exactly the fields its template declares. Fields a template does not declare, such as `spaceId` on a reply and `courseId` on granted access, are no longer passed to a custom `TemplateRenderer`. A template that lacks a field fails the type check.
