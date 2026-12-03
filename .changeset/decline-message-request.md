---
"@headless-lms/core": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

The recipient of a message request can decline it with `POST /api/chats/{chatId}/decline` (`declineChat`, `ChatService.decline`). The pending direct chat becomes `closed` and `discussion.chat.updated` is emitted. Nobody can send in a closed chat, so the sender cannot send that person another request in that community; `startDirectChat` returns the closed chat.
