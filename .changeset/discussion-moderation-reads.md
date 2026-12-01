---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

Discussion reads return every field of their shape to every caller they allow. Moderators read flags, a removed comment's text and a deleted message's content through the moderation reads, and the flag list pages by flagged item.

**Reshaped**

- `listFlags`, `GET /api/communities/:communityId/flags`: one row per flagged item (`FlaggedItem`), not per flag. Each row has `type`, `item` (with `mentions` added: `orgUserId`, `name`), `space` or `chat`, `flags` (every open flag on the item, oldest first: `id`, `reporter`, `reason`, `createdAt`) and `flaggedAt` (when the oldest open flag was raised). `total` and `counts` both count flagged items. New filter `itemId`. `FlagListItem` is removed.
- `listComments`, `GET /api/comments`: rows are `CommentModerationItem`, the comment shape with `body` and `mentions` always filled (also for a removed comment) and `flags` (the open flags, oldest first). `authorEmail` is removed.
- `CommentView` (`listActivityComments`, `listPostComments`, `getComment` and every comment command): `flags` and `authorEmail` are removed. A removed comment has `body` null and `mentions` empty for every caller.
- `PostListItem` and `PostDetail` (`listPosts`, `getPost` and every post command): `flags` is removed.
- `MessageListItem` and `MessageDetail` (`listMessages`, `getMessage` and every message command): `flags` is removed. A deleted message has an empty `body`, no `attachments` and no `mentions` for every caller. `ChatListItem.lastMessage.body` is empty for a deleted message for every caller.
- `listPosts`: the `flaggedAt` sort requires `communities:moderate` on the community; 403 otherwise.

**Moved**

- `createPost`: `POST /api/communities/:communityId/posts` with `spaceId` in the body. `POST /api/communities/:communityId/spaces/:spaceId/posts` is removed.
- `setPostReactionPolicy`: `PUT /api/posts/:postId/reaction-policy`. `PUT /api/posts/:postId/reactions` is removed.

**Changed refusals**

- The comment commands (`createActivityComment`, `editComment`, `removeComment`, `restoreComment`, `approveComment`, `setCommentReaction`, `clearCommentReaction`, `flagComment`, `resolveCommentFlags`) answer 404, not 403, when the caller cannot open the activity. A grant holder opens an activity only while its course and the activity are published, as the comment lists already required.
- The comment commands answer 404 for a comment awaiting review to anyone other than its author and its moderators, so nobody else can flag or react to it.
