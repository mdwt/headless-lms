---
"@headless-lms/core": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
"@headless-lms/adapter-db": minor
---

A chat message needs text or at least one attachment, so a message of only photos is accepted, a message request included. Its `body` is empty; `deletedAt` tells it apart from a deleted message. `startDirectChat` sends a message of only the attachments when `body` is null or empty and `assetIds` is not empty. An edit may clear the text of a message that has attachments. Notifications, emails and pushes about a message with no text say "sent a photo" where the sender leads, as in a new message or a message request, and "a photo" where the message is named, as in a reaction or the notifications list.
