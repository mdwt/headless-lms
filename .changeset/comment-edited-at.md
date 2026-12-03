---
"@headless-lms/core": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
"@headless-lms/adapter-db": minor
---

A comment now carries `editedAt`: the time its author last changed the text, or null when it was never edited. Editing a comment with the same text leaves it null. Comment reads, the `editComment` response and the `discussion.comment.*` events return it. Adds a nullable `edited_at` column to `comments`.
