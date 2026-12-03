export type {
  ActivityCommentsRule,
  BlockedUser,
  BlockListItem,
  BlocksQuery,
  Chat,
  ChatDetail,
  ChatKind,
  ChatLastMessage,
  ChatListItem,
  ChatLiveEvent,
  ChatStatus,
  ChatsPage,
  ChatsQuery,
  ChatState,
  ChatStates,
  ChatUnreadSummary,
  ChatUser,
  CommentFlagResolution,
  CommentStatus,
  DigestRun,
  Mention,
  MentionItemType,
  MentionListItem,
  Message,
  MessageAttachment,
  MessageDetail,
  MessageFile,
  MessageFlag,
  MessageFlagResolution,
  MessageListItem,
  MessageReaction,
  MessagesQuery,
  Post,
  PostAsset,
  PostDetail,
  PostListItem,
  PostSpaceRef,
  PostsQuery,
  PostsSort,
  FlagCounts,
  FlagItemType,
  FlaggedItem,
  FlagsQuery,
  PostBookmark,
  PostFlag,
  PostFlagResolution,
  PostReaction,
  PostStatus,
  ReactionEmoji,
  ReactionCounts,
  Subscription,
  SubscriptionItemType,
  SubscriptionState,
  SubscriptionDetail,
  CommentReaction,
  CommentSettings,
  CommentsConfig,
  CommentDetail,
  CommentListItem,
  CommentModerationItem,
  CommentActivity,
  CommentPost,
  CommentCounts,
  CommentsSort,
  CommentThreadsQuery,
  FlagListItem,
  FlagsPage,
  ListCommentsQuery,
} from './schemas/discussion.js';
import type {
  CommentCounts,
  CommentModerationItem,
  CommentsConfig,
  CommentStatus,
  CommentListItem,
} from './schemas/discussion.js';
import type { Page } from './shared.js';

export interface ActivityCommentsPage extends Page<CommentListItem> {
  config: CommentsConfig;
}

export interface CommentsPage extends Page<CommentModerationItem> {
  counts: CommentCounts;
}

export interface Comment {
  readonly id: string;
  readonly orgId: string;
  readonly activityId: string | null;
  readonly postId: string | null;
  readonly communityId: string | null;
  readonly parentId: string | null;
  readonly orgUserId: string | null;
  body: string;
  status: CommentStatus;
  removedBy: string | null;
  editedAt: Date | null;
  readonly createdAt: Date;
  updatedAt: Date;
}

export interface CommentAuthor {
  id: string;
  firstName: string | null;
  lastName: string | null;
  displayName: string | null;
  headline: string | null;
  image: string | null;
  imageAssetId: string | null;
  team: boolean;
  roleName: string | null;
}

export interface CommentFlag {
  readonly id: string;
  readonly orgId: string;
  readonly commentId: string;
  readonly orgUserId: string;
  readonly reason: string;
  resolvedAt: Date | null;
  resolution: 'dismissed' | 'removed' | null;
  resolvedBy: string | null;
  readonly createdAt: Date;
  updatedAt: Date;
}
export type { Page } from './shared.js';
