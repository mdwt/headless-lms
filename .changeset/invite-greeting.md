---
"@headless-lms/core": patch
"@headless-lms/adapter-email-templates": patch
---

The student invitation email greets the person by their stored first and last name, never by their email address. A new person gets the name the invite gives; an existing account keeps its own. With no stored name the greeting carries no name. `studentInvite`'s `studentName` is `null` when there is no name.
