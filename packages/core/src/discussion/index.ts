// discussion context — public surface. Re-export only what other layers may use.
export { DiscussionServiceImpl, DEFAULT_SETTINGS } from './service.js';
export { PostServiceImpl } from './posts.js';
export { ModerationServiceImpl } from './moderation.js';
export type { ModerationServiceParams } from './moderation.js';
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
export { mentionTokens, nameMentions } from './mentions.js';
export { DiscussionItemTitles } from './titles.js';
export { discussionEvents } from './events.js';
export {
  DIGEST_OPEN_JOB,
  POST_PUBLISH_JOB,
  discussionJobs,
  discussionRecurringJobs,
} from './jobs.js';
export type {
  ActivityCommentSummary,
  DiscussionService,
  DiscussionRepository,
  DiscussionUnitOfWork,
  DiscussionWriteScope,
  Actor,
  AuthorProfileReader,
  CommentReactions,
  CommentCounts,
  CommentsPage,
  CommentWithin,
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
  CommentThreadsQuery,
  CommentThreadsPageQuery,
  MessagesQuery,
  MessagePageQuery,
  BookmarkQuery,
  BookmarksQuery,
  OwnPostsQuery,
  PostReactions,
  MessageReactions,
  CommunityModerationCounts,
  ModeratedCommunitySummary,
  ModerationSummary,
  CommunitySpaceCounter,
  FlaggedMessage,
  ModerationChat,
  ModerationComment,
  ModerationFlag,
  ModerationItem,
  ModerationItemRef,
  ModerationItemsQuery,
  ModerationItemsScope,
  ModerationService,
  SpaceModerationCounts,
  PostService,
  PublishedPost,
  StartDirectInput,
  StartGroupInput,
  SendMessageInput,
  ChatListItem,
  ChatListQuery,
  ChatInboxRow,
  ChatLiveReads,
  ChatMemberState,
  ChatMemberStates,
  ChatUnread,
  LiveChat,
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
  CommentReport,
  CommentSettings,
} from './model.js';
export type {
  CommentsConfig,
  CommentView,
  CommentReportSummary,
  CommentListItem,
  ListCommentsQuery,
  ReactionCounts,
  ReactionEmoji,
} from './types.js';
export type { DiscussionEvent } from './events.js';
export type { ChatLiveEvent, ChatUnreadSummary, LiveMessage } from '../types/index.js';
