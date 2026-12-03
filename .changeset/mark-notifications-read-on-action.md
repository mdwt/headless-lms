---
"@headless-lms/core": patch
"@headless-lms/server": patch
"@headless-lms/adapter-db": patch
---

Acting on what a notification is about marks it read: accepting a message request marks the request read, accepting a space invitation marks the invitation read, and reading a chat marks its message notifications read up to the message read. Each raises `automation.notifications.read`. `discussion.chat.updated` carries `metadata.previousStatus: 'pending'` when a request is accepted.
