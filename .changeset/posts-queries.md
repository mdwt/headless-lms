---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

Posts are one resource with one list, read through queries, and the open flags of a community are one list.

**Added**

- `listPosts`, `GET /api/communities/:communityId/posts`: the posts of a community in the spaces the caller can open. It returns published posts, the caller's own posts in every status and, for a holder of `communities:moderate` on the community, pending and removed posts. The query takes `page`, `pageSize`, `sort`, `status`, `spaceId`, `topicId`, `author`, `bookmarked` and `flagged`. `status` takes several values, repeated or separated by commas. `author` takes `me` or an org user id. `flagged` requires `communities:moderate` on the community and is a 403 without it. `sort` takes `pinned` (the default: pinned first, then newest published), `publishedAt`, `createdAt`, `bookmarkedAt` and `flaggedAt`, the last four also with `-` for the reverse order; another value is a 400. 404 for a caller who is not a member of the community.
- `listFlags`, `GET /api/communities/:communityId/flags`: one row per open flag on a post, a comment on a post or a chat message of the community, for a holder of `communities:moderate` who is a member of it. Each row has the flag (`id`, `reporter`, `reason`, `createdAt`), `type` (`post`, `comment` or `message`) and `item`. A post row's `item` has `id`, `title`, `body`, `status`, `author` and `createdAt`, with `space` (`id`, `name`). A comment row's `item` has `id`, `postId`, `postTitle`, `body`, `status`, `author` and `createdAt`, with `space`. A message row's `item` has `id`, `body`, `deletedAt`, `attachments` (each `assetId`, `url`), `author` and `createdAt`, with `chat` (`id`, `kind`, `lockedAt`, `participantCount`). The page also has `counts` (`post`, `comment`, `message`): how many items of each kind carry an open flag. The query takes `page`, `pageSize`, `type` and `spaceId`. Items come in the order they were first flagged, with the flags of one item next to each other.

**Reshaped**

- A post (`getPost`, each row of `listPosts`, and the answer of every post command that returns the post) gains `space` (`id`, `name`) and `flags`. `flags` holds the open flags, oldest first, each in the one flag shape a comment's `flags` also uses (`id`, `reporter`, `reason`, `createdAt`), for a holder of `communities:moderate` on the community, and is null for anyone else. The other fields are unchanged: `orgId`, `id`, `communityId`, `spaceId`, `orgUserId`, `author`, `topicId`, `title`, `body`, `extra`, `coverAssetId`, `coverUrl`, `status`, `scheduledAt`, `publishedAt`, `removedBy`, `pinned`, `commentsClosed`, `reactionsEnabled`, `assets`, `reactions`, `viewerReaction`, `commentCount`, `subscription`, `bookmarked`, `mentions`, `createdAt` and `updatedAt`.
- Every operation on one post is keyed by the post id under `/api/posts/:postId`: `getPost` (`GET`), `updatePost` (`PATCH`), `submitPost`, `schedulePost`, `unschedulePost`, `pinPost`, `unpinPost`, `closePostComments` (`/comments/close`), `openPostComments` (`/comments/open`), `setPostReactionPolicy` (`PUT /reactions`), `setPostReaction` and `clearPostReaction` (`PUT` and `DELETE /reaction`), `setPostSubscription` (`PUT /subscription`), `bookmarkPost` and `unbookmarkPost` (`POST` and `DELETE /bookmark`) and `flagPost` (`POST /flags`). They were under `/api/member/posts/:postId`.
- `createPost` is `POST /api/communities/:communityId/spaces/:spaceId/posts` (was under `/api/member`).
- `approvePost`, `removePost`, `restorePost` and `resolvePostFlags` are `POST /api/posts/:postId/approve`, `/remove`, `/restore` and `/flags/resolve` (were `approveCommunityPost`, `removeCommunityPost`, `restoreCommunityPost` and `resolveCommunityPostFlags` under `/api/communities/:communityId/posts/:postId`). The path no longer names the community.
- `setPostReaction` and `clearPostReaction` return the post, whose `reactions` and `viewerReaction` carry the new counts, in place of the counts alone.
- `flagPost` returns the post with status 200, in place of the flag with 201, and `resolvePostFlags` returns the post with status 200, in place of a 204. For a moderator the post's `flags` shows the change at once. Flagging a post a second time changes nothing.

**Removed**

- `getMemberFeed`, `GET /api/member/communities/:communityId/feed`. Use `listPosts` with `status=published`.
- `getSpaceFeed`, `GET /api/member/communities/:communityId/spaces/:spaceId/feed`. Use `listPosts` with `status=published` and `spaceId`, and `topicId` for one topic. A space the caller cannot open, or an unknown topic, returns no rows in place of a 404.
- `listOwnPosts`, `GET /api/member/communities/:communityId/own-posts`. Use `listPosts` with `author=me` and `sort=-createdAt`.
- `listBookmarkedPosts`, `GET /api/member/communities/:communityId/bookmarks`. Use `listPosts` with `bookmarked=true` and `sort=-bookmarkedAt`.
- `getCommunityQueue`, `GET /api/communities/:communityId/queue`, and `getCommunitySpaceQueue`, `GET /api/communities/:communityId/spaces/:spaceId/queue`. Posts awaiting review are `listPosts` with `status=pending`; flagged posts are `listPosts` with `flagged=true`, each with its `flags`; flags on posts, comments and messages are `listFlags`, with `spaceId` for one space.

**MCP tools**

- Added `list_posts`, `get_post` and `list_flags`, with the filters and fields of the endpoints.
- `approve_post`, `remove_post`, `restore_post` and `dismiss_post_flags` take `postId` and no `communityId`, and each returns the post as `get_post` reads it.
- Removed `get_space_moderation_queue` and `get_community_moderation_queue`; use `list_posts` with `status=pending` and `list_flags`.

**For code built on the packages**

- `@headless-lms/core/discussion` exports `PostsQueries`, `postsQueryAccess`, `FlagsQueries`, `flagsQueryAccess`, `FlagsPage`, `PostFileUrls`, `PostCoverFile`, `PostBodyFile`, `createPostFileUrls`, `READER_STATUSES` and `MODERATOR_STATUSES`, and the scope every discussion query takes: `CommunityScope`, `ContentReach`, `PermissionReach`, `communityScope` and `communityReach`. `createPostFileUrls` takes `AssetLinks` from `@headless-lms/core/assets` as `links`.
- `@headless-lms/core/schemas` exports `postListItemSchema`, `postDetailSchema`, `postSpaceRefSchema`, `postsQuerySchema`, `postsSortSchema`, `flagListItemSchema`, `postFlagListItemSchema`, `commentFlagListItemSchema`, `messageFlagListItemSchema`, `flagItemTypeSchema`, `flagCountsSchema` and `flagsQuerySchema`, with their types in `@headless-lms/core/types`. `postViewSchema`, `flaggedCommentSchema`, `flaggedCommentViewSchema` and the types `PostView`, `FlaggedComment` and `FlaggedCommentView` are gone.
- `@headless-lms/adapter-db` exports `DrizzlePostsQueries` and `DrizzleFlagsQueries`. `DrizzleDiscussionRepository` no longer has `listPublishedPosts`, `listPostsByAuthor`, `listBookmarkedPosts`, `listPendingPosts`, `pendingPostCounts`, `postReactionsOf`, `bookmarkedPostsAmong`, `listOpenPostFlags`, `flaggedPostCounts`, `listOpenCommentFlagsForSpaces`, `flaggedCommentCounts` and `publishedCommentCounts`.
- The server's container has `queries.posts` and `queries.flags`.
- `PostService` no longer has `spaceFeed`, `memberFeed`, `listOwn`, `listBookmarked`, `getPost`, `moderationQueue` and `communityModerationQueue`. `create`, `update`, `submit`, `schedule`, `unschedule`, `approve`, `remove`, `restore`, `pin`, `unpin`, `closeComments`, `openComments` and `setReactions` return the stored `Post`, and `setReaction` returns nothing. `approve`, `remove`, `restore` and `resolveFlags` no longer take a community id. `PostServiceParams` no longer takes `profiles` and `fileUrls`, and its `images` needs only `ownsImage`, `ownsUpload` and `syncPublicImages`. The types `PostReactions`, `BookmarkQuery`, `FeedQuery`, `PageQuery`, `SpaceModerationQueue`, `SpaceQueueCounts` and `CommunityModerationQueue` and the constant `MODERATION_QUEUE_LIMIT` are gone.
