---
"@headless-lms/core": patch
---

A grant that opens a community sends only the community welcome, not an access granted notice as well. A grant to a course, download or anything else still sends access granted. A bundle grant sends access granted when the bundle holds anything besides the communities it opens, and a welcome for each community. An automation's `sendEmail` with `accessGranted` sends nothing for a grant to a community the grant opens.
