// discussion context — public surface. Re-export only what other layers may use.
export { DiscussionServiceImpl, DEFAULT_SETTINGS } from './service.js';
export { PostServiceImpl } from './posts.js';
export { DigestServiceImpl, latestDueAt } from './digests.js';
export { ChatServiceImpl } from './chats.js';
export { CHAT_CHANNEL, ChatHub, ChatLiveForwarder } from './live.js';
export type {
  ChatChange,
  ChatHubOptions,
  ChatHubParams,
  ChatLiveForwarderParams,
  LiveRegistration,
} from './live.js';
export { SubscriptionServiceImpl, activeSubscription } from './subscriptions.js';
export { authorName, authorView } from './authors.js';
export { isTeam, skipsReview, teamBadge, NO_BADGE } from './rules.js';
export type { ReviewedItem, TeamBadge } from './rules.js';
export { UNNAMED, mentionTokens, nameMentions } from './mentions.js';
export { DiscussionItemTitles } from './titles.js';
export { discussionEvents } from './events.js';
export {
  DIGEST_OPEN_JOB,
  POST_PUBLISH_JOB,
  discussionJobs,
  discussionRecurringJobs,
} from './jobs.js';
export type {
  DiscussionService,
  DiscussionRepository,
  DiscussionUnitOfWork,
  DiscussionWriteScope,
  Actor,
  AuthorProfileReader,
  ContentAccessReader,
  PostCommentInput,
  AuthorPermissionReader,
  CommunityAccess,
  SpaceReader,
  OpenableSpace,
  ActivityGetter,
  CreatePostInput,
  UpdatePostInput,
  PostPatch,
  PostGuard,
  FeedQuery,
  ItemTitle,
  ItemTitles,
  PageQuery,
  MessageReactions,
  PostService,
  PublishedPost,
  StartDirectInput,
  StartGroupInput,
  SendMessageInput,
  ChatLiveReads,
  ChatMemberState,
  ChatMemberStates,
  ChatUnread,
  ReactionChange,
  ChatService,
  DigestScheduleReader,
  DigestService,
  MuteInput,
  SubscriptionInput,
  SubscriptionService,
} from './ports.js';
export type {
  Comment,
  CommentAuthor,
  CommentStatus,
  CommentReaction,
  CommentFlag,
  CommentSettings,
} from './model.js';
export type {
  ActivityCommentsPage,
  CommentActivity,
  CommentCounts,
  CommentPost,
  CommentsConfig,
  CommentsPage,
  CommentsSort,
  CommentThreadsQuery,
  CommentView,
  FlagView,
  ListCommentsQuery,
  ReactionCounts,
  ReactionEmoji,
} from './types.js';
export { commentsQueryAccess } from './queries/comments.js';
export type { CommentsQueries, CommentsScope, PermissionReach } from './queries/comments.js';
export type { DiscussionEvent } from './events.js';
export type { ChatLiveEvent, ChatUnreadSummary, LiveMessage } from '../types/index.js';
export { UNNAMED_MEMBER } from './mentions.js';
export { createPostFileUrls, postsQueryAccess } from './queries/posts.js';
export type {
  CommunityScope,
  PermissionReach,
  PostBodyFile,
  PostCoverFile,
  PostFileUrls,
  PostsQueries,
  PostsScope,
} from './queries/posts.js';
export { flagsQueryAccess } from './queries/flags.js';
export type { FlagsPage, FlagsQueries } from './queries/flags.js';
export type { ChatLiveEvent, ChatUnreadSummary } from '../types/index.js';
export { chatsQueryAccess, chatsQueryScope } from './queries/chats.js';
export type {
  ChatsPage,
  ChatsQueries,
  ChatsQueryScope,
  PermissionReach,
} from './queries/chats.js';
