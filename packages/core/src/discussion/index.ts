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
  ItemTitle,
  ItemTitles,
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
export { communityReach, communityScope } from './queries/scope.js';
export type { CommunityScope, ContentReach, PermissionReach } from './queries/scope.js';
export { MODERATOR_STATUSES, READER_STATUSES } from './post-visibility.js';
export { commentsQueryAccess } from './queries/comments.js';
export type { CommentsQueries, CommentsScope } from './queries/comments.js';
export { createPostFileUrls, postsQueryAccess } from './queries/posts.js';
export type { PostBodyFile, PostCoverFile, PostFileUrls, PostsQueries } from './queries/posts.js';
export { flagsQueryAccess } from './queries/flags.js';
export type { FlagsPage, FlagsQueries } from './queries/flags.js';
export { chatsQueryAccess } from './queries/chats.js';
export type { ChatsPage, ChatsQueries } from './queries/chats.js';
export type { DiscussionEvent } from './events.js';
export type { ChatLiveEvent, ChatUnreadSummary } from '../types/index.js';
