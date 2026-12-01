---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

Comments on activities and on posts are one resource, read through queries, with one set of commands keyed by the comment.

**One comment shape**

Every list and every command returns the same comment: `id`, `parentId`, `activity` (`id`, `title`, `courseId`, `courseTitle`) or `post` (`id`, `title`, `spaceId`, `communityId`), `author` (with `team` and `roleName` on the comment's course or community), `authorEmail`, `body`, `status`, `removedBy`, `reactions`, `viewerReaction`, `mentions` (each `orgUserId`, `name`), `flags` (each `id`, `reporter`, `reason`, `createdAt`), `createdAt` and `updatedAt`.

- `activity` is null for a comment on a post and `post` is null for a comment on an activity. They replace `activityId`, `postId` and `communityId`.
- `viewerReaction` is null when you have no reaction; it was absent before.
- `flags` holds the open flags for a caller who moderates the comment, and is null for everyone else.
- `body` and `mentions` of a removed comment are null and empty, except for a caller who moderates it.
- `authorEmail` is set for a holder of `courses:moderate` on the course of a comment on an activity, and null otherwise.

**Added**

- `approveComment`, `POST /api/comments/:commentId/approve`: publishes a comment awaiting review.
- `restoreComment`, `POST /api/comments/:commentId/restore`: publishes a removed comment again.
- `removeComment`, `POST /api/comments/:commentId/remove`: for the author or a moderator.

**Reshaped**

- `listComments`, `GET /api/comments`: lists the comments on the activities of the courses you hold `courses:moderate` on and on the posts you can see in the communities you hold `communities:moderate` on. Rows are comments in the one shape. The query takes `page`, `pageSize`, `search`, `sort`, `status`, `flagged` (was `reported`), `courseId`, `communityId`, `activityId` and `orgUserId`. `sort` takes `createdAt`, `updatedAt`, `status` and `title` (was `activityTitle`), each with `-` for descending; another value is a 400. `counts` has `pending`, `published`, `removed` and `flagged` (was `reported`). A caller who moderates nothing gets a 403.
- `listActivityComments`, `GET /api/activities/:activityId/comments` (was `GET /api/member/activities/:activityId/comments`): takes `page` and `pageSize` and returns a page (`rows`, `total`, `page`, `pageSize`) with `config`, in place of `{ config, comments }`. Rows come in thread order, each top-level comment followed by its replies; the page size and `total` count top-level comments. An activity you cannot open is a 404.
- `listPostComments`, `GET /api/posts/:postId/comments` (was `GET /api/member/posts/:postId/comments`): rows come in thread order and in the one shape.
- `createActivityComment`, `POST /api/activities/:activityId/comments` (was `postComment`, `POST /api/member/activities/:activityId/comments`).
- `createPostComment`, `POST /api/posts/:postId/comments` (was `POST /api/member/posts/:postId/comments`).
- `editComment`, `PATCH /api/comments/:commentId` (was `PATCH /api/member/comments/:commentId`). `PATCH /api/comments/:commentId` no longer publishes a comment.
- `setCommentReaction` and `clearCommentReaction`, `PUT` and `DELETE /api/comments/:commentId/reaction` (were under `/api/member`): return the comment, in place of `{ reactions, viewerReaction }`.
- `flagComment`, `POST /api/comments/:commentId/flags` (was `reportComment`, `POST /api/member/comments/:commentId/reports`): returns the comment, in place of the flag. Flagging a comment a second time changes nothing, also after the first flag was resolved.
- `resolveCommentFlags`, `POST /api/comments/:commentId/flags/resolve` (was under `/api/member`): returns the comment, in place of a 204, and writes the `resolution` from the body.

**Removed**

- `deleteComment`, `DELETE /api/member/comments/:commentId`, and `moderateRemoveComment`, `DELETE /api/comments/:commentId`. Use `removeComment`.
- `publishComment`, `PATCH /api/comments/:commentId` with `{ status: "published" }`, `approveMemberComment` and `restoreMemberComment`. Use `approveComment` and `restoreComment`.
- `dismissCommentReports`, `DELETE /api/comments/:commentId/reports`. Use `resolveCommentFlags`.
- `replyToComment`, `POST /api/comments/:commentId/replies`. Create a comment with `parentId`.
- `removeCommunityComment`, `restoreCommunityComment` and `resolveCommunityCommentFlags` under `/api/communities/:communityId/comments/:commentId`. Use `removeComment`, `restoreComment` and `resolveCommentFlags`.

**MCP tools**

- `list_comments` returns comments in the one shape, covers post comments in the communities you moderate, and filters on `flagged` and `communityId`.
- Added `create_activity_comment`, `create_post_comment`, `approve_comment`, `restore_comment` and `dismiss_comment_flags`. `remove_comment` covers comments on posts. Each returns the comment.
- Removed `publish_comment`, `dismiss_comment_reports`, `reply_to_comment`, `dismiss_post_comment_flags`, `remove_post_comment` and `restore_post_comment`.

**For code built on the packages**

- `@headless-lms/core/discussion` exports `CommentsQueries`, `commentsQueryAccess`, `CommentsScope` (a `CommunityScope` with `courses`) and `UNNAMED`. `@headless-lms/core/schemas` exports `commentViewSchema` in the new shape, `commentActivitySchema`, `commentPostSchema`, `flagViewSchema`, `commentCountsSchema`, `commentsSortSchema`, `listCommentsQuerySchema`, `commentThreadsQuerySchema` and `commentFlagSchema` (was `commentReportSchema`), with their types and `ActivityCommentsPage` and `CommentsPage` in `@headless-lms/core/types`. `commentListItemSchema` and `commentReportSummarySchema` are gone.
- `@headless-lms/adapter-db` exports `DrizzleCommentsQueries` and `CommentsQueryPorts`. The server's container has `queries.comments`.
- `DiscussionService` no longer has `activityComments`, `postComments`, `listComments`, `replyToComment` and `publish`. `postComment` returns the new comment's id; `edit`, `remove`, `restore`, `approve` and `setReaction` return nothing; `remove`, `restore` and `resolveFlags` (was `resolveReports`) no longer take where the comment must be, and `resolveFlags` takes the resolution; `flag` (was `reportComment`) returns the saved flag. `DiscussionServiceParams` no longer takes `fileUrls`, and `ActivityGetter` no longer has `listActivityOutline`.
- `DiscussionRepository` no longer has `listCommentsByActivity`, `listCommentThreadsByPost`, `commentReactionsOf`, `listOpenCommentReports` and `listComments`. `insertCommentFlag` and `resolveCommentFlags` replace `insertCommentReport` and `resolveCommentReports`, and `findCommentFlag(orgId, commentId, orgUserId)` is new.
- The types `ActivityComments`, `CommentReactions`, `CommentWithin`, `PostThreadsQuery`, `CommentListItem` and `CommentReportSummary` are gone, and `CommentReport` is now `CommentFlag`.
