import type { DbExecutor } from "../client.js";
import type {
  BookmarkQuery,
  ChatInboxRow,
  ChatListQuery,
  ChatMemberStates,
  ChatUnread,
  ChatUnreadSummary,
  CommentCounts,
  CommentReactions,
  DiscussionRepository,
  FeedQuery,
  MessagePageQuery,
  MessageReactions,
  ModerationItemRef,
  ModerationItemsScope,
  OwnPostsQuery,
  PostGuard,
  PostPatch,
  PostReactions,
  CommentThreadsQuery,
  PublishedPost,
  ReactionChange,
} from "@headless-lms/core/discussion";
import type {
  Chat,
  ChatUser,
  Comment,
  CommentReport,
  DigestRun,
  ListCommentsQuery,
  Logger,
  MentionItemType,
  Message,
  MessageFlag,
  MessageFlagResolution,
  Page,
  Post,
  PostFlag,
  PostFlagResolution,
  ReactionEmoji,
  Subscription,
  SubscriptionItemType,
} from "@headless-lms/core/types";
import { noopLogger } from "@headless-lms/core/shared/logger";
import { translateDbErrors } from "./pg-errors.js";
import * as commentQueries from "./discussion/comments.js";
import * as postQueries from "./discussion/posts.js";
import * as chatQueries from "./discussion/chats.js";
import * as subscriptionQueries from "./discussion/subscriptions.js";
import * as mentionQueries from "./discussion/mentions.js";
import * as digestRunQueries from "./discussion/digest-runs.js";
import * as moderationQueries from "./discussion/moderation.js";

export class DrizzleDiscussionRepository implements DiscussionRepository {
  constructor(
    private readonly db: DbExecutor,
    private readonly logger: Logger = noopLogger,
  ) {}

  insertComment(orgId: string, comment: Comment): Promise<Comment> {
    return commentQueries.insertComment(this.db, orgId, comment);
  }

  findComment(orgId: string, id: string): Promise<Comment | null> {
    return commentQueries.findComment(this.db, orgId, id);
  }

  commenterIds(
    orgId: string,
    target: { postId: string } | { activityId: string },
  ): Promise<string[]> {
    return commentQueries.commenterIds(this.db, orgId, target);
  }

  updateComment(
    orgId: string,
    id: string,
    patch: Partial<Pick<Comment, "body" | "status" | "removedBy" | "updatedAt">>,
  ): Promise<Comment | null> {
    return commentQueries.updateComment(this.db, orgId, id, patch);
  }

  listCommentThreadsByActivity(
    orgId: string,
    activityId: string,
    query: CommentThreadsQuery,
  ): Promise<Page<Comment>> {
    return commentQueries.listCommentThreadsByActivity(this.db, orgId, activityId, query);
  }

  countActivityComments(
    orgId: string,
    activityId: string,
    reader: Pick<CommentThreadsQuery, "viewerId" | "seesHeld">,
  ): Promise<number> {
    return commentQueries.countActivityComments(this.db, orgId, activityId, reader);
  }

  listCommentThreadsByPost(
    orgId: string,
    postId: string,
    query: CommentThreadsQuery,
  ): Promise<Page<Comment>> {
    return commentQueries.listCommentThreadsByPost(this.db, orgId, postId, query);
  }

  commentReactionsOf(
    orgId: string,
    commentIds: string[],
    viewerId: string,
  ): Promise<Record<string, CommentReactions>> {
    return commentQueries.commentReactionsOf(this.db, orgId, commentIds, viewerId);
  }

  setCommentReaction(
    orgId: string,
    commentId: string,
    orgUserId: string,
    emoji: ReactionEmoji | null,
  ): Promise<boolean> {
    return commentQueries.setCommentReaction(this.db, orgId, commentId, orgUserId, emoji);
  }

  insertCommentReport(orgId: string, report: CommentReport): Promise<CommentReport | null> {
    return commentQueries.insertCommentReport(this.db, orgId, report);
  }

  findComments(orgId: string, ids: string[]): Promise<Comment[]> {
    return commentQueries.findComments(this.db, orgId, ids);
  }

  commentCounts(orgId: string, activityIds: string[]): Promise<CommentCounts> {
    return commentQueries.commentCounts(this.db, orgId, activityIds);
  }

  listModerationItems(
    orgId: string,
    query: ModerationItemsScope,
  ): Promise<Page<ModerationItemRef>> {
    return moderationQueries.listModerationItems(this.db, orgId, query);
  }

  flaggedCommentCounts(orgId: string, spaceIds: string[]): Promise<Record<string, number>> {
    return commentQueries.flaggedCommentCounts(this.db, orgId, spaceIds);
  }

  publishedCommentCounts(orgId: string, postIds: string[]): Promise<Record<string, number>> {
    return commentQueries.publishedCommentCounts(this.db, orgId, postIds);
  }

  listOpenCommentReports(orgId: string, commentIds: string[]): Promise<CommentReport[]> {
    return commentQueries.listOpenCommentReports(this.db, orgId, commentIds);
  }

  resolveCommentReports(
    orgId: string,
    commentId: string,
    resolved: {
      resolvedAt: Date;
      resolvedBy: string;
      resolution: "dismissed" | "removed";
    },
  ): Promise<void> {
    return commentQueries.resolveCommentReports(this.db, orgId, commentId, resolved);
  }

  listComments(
    orgId: string,
    query: ListCommentsQuery,
    activityTitles: Record<string, string>,
  ): Promise<Page<Comment>> {
    return commentQueries.listComments(this.db, orgId, query, activityTitles);
  }

  insertPost(orgId: string, post: Post): Promise<Post> {
    return postQueries.insertPost(this.db, this.logger, orgId, post);
  }

  updatePost(orgId: string, id: string, patch: PostPatch): Promise<Post | null> {
    return postQueries.updatePost(this.db, orgId, id, patch);
  }

  updatePostIf(
    orgId: string,
    id: string,
    guard: PostGuard,
    patch: PostPatch,
  ): Promise<Post | null> {
    return postQueries.updatePostIf(this.db, orgId, id, guard, patch);
  }

  findPost(orgId: string, id: string): Promise<Post | null> {
    return postQueries.findPost(this.db, orgId, id);
  }

  findPosts(orgId: string, ids: string[]): Promise<Post[]> {
    return postQueries.findPosts(this.db, orgId, ids);
  }

  publishedPostsBetween(
    orgId: string,
    communityId: string,
    from: Date,
    to: Date,
  ): Promise<PublishedPost[]> {
    return postQueries.publishedPostsBetween(this.db, orgId, communityId, from, to);
  }

  listPublishedPosts(orgId: string, spaceIds: string[], query: FeedQuery): Promise<Page<Post>> {
    return postQueries.listPublishedPosts(this.db, orgId, spaceIds, query);
  }

  listPostsByAuthor(
    orgId: string,
    orgUserId: string,
    spaceIds: string[],
    query: OwnPostsQuery,
  ): Promise<Page<Post>> {
    return postQueries.listPostsByAuthor(this.db, orgId, orgUserId, spaceIds, query);
  }

  listBookmarkedPosts(
    orgId: string,
    orgUserId: string,
    spaceIds: string[],
    query: BookmarkQuery,
  ): Promise<Page<Post>> {
    return postQueries.listBookmarkedPosts(this.db, orgId, orgUserId, spaceIds, query);
  }

  pendingPostCounts(orgId: string, spaceIds: string[]): Promise<Record<string, number>> {
    return postQueries.pendingPostCounts(this.db, orgId, spaceIds);
  }

  postReactionsOf(
    orgId: string,
    postIds: string[],
    viewerId: string,
  ): Promise<Record<string, PostReactions>> {
    return postQueries.postReactionsOf(this.db, orgId, postIds, viewerId);
  }

  setPostReaction(
    orgId: string,
    postId: string,
    orgUserId: string,
    emoji: ReactionEmoji | null,
  ): Promise<boolean> {
    return postQueries.setPostReaction(this.db, orgId, postId, orgUserId, emoji);
  }

  bookmarkPost(orgId: string, postId: string, orgUserId: string): Promise<void> {
    return postQueries.bookmarkPost(this.db, orgId, postId, orgUserId);
  }

  unbookmarkPost(orgId: string, postId: string, orgUserId: string): Promise<void> {
    return postQueries.unbookmarkPost(this.db, orgId, postId, orgUserId);
  }

  bookmarkedPostsAmong(orgId: string, postIds: string[], orgUserId: string): Promise<string[]> {
    return postQueries.bookmarkedPostsAmong(this.db, orgId, postIds, orgUserId);
  }

  topicsInUse(orgId: string, spaceId: string, topicIds: string[]): Promise<string[]> {
    return postQueries.topicsInUse(this.db, orgId, spaceId, topicIds);
  }

  assetsInUse(orgId: string, assetIds: string[]): Promise<string[]> {
    return postQueries.assetsInUse(this.db, orgId, assetIds);
  }

  insertPostFlag(orgId: string, flag: PostFlag): Promise<PostFlag | null> {
    return postQueries.insertPostFlag(this.db, orgId, flag);
  }

  findPostFlag(orgId: string, postId: string, orgUserId: string): Promise<PostFlag | null> {
    return postQueries.findPostFlag(this.db, orgId, postId, orgUserId);
  }

  listOpenPostFlagsOn(orgId: string, postIds: string[]): Promise<PostFlag[]> {
    return postQueries.listOpenPostFlagsOn(this.db, orgId, postIds);
  }

  flaggedPostCounts(orgId: string, spaceIds: string[]): Promise<Record<string, number>> {
    return postQueries.flaggedPostCounts(this.db, orgId, spaceIds);
  }

  resolvePostFlags(
    orgId: string,
    postId: string,
    resolved: { resolvedAt: Date; resolvedBy: string; resolution: PostFlagResolution },
  ): Promise<void> {
    return postQueries.resolvePostFlags(this.db, orgId, postId, resolved);
  }

  lockDirectPair(
    orgId: string,
    communityId: string,
    orgUserId: string,
    otherOrgUserId: string,
  ): Promise<void> {
    return chatQueries.lockDirectPair(this.db, orgId, communityId, orgUserId, otherOrgUserId);
  }

  findDirectChat(
    orgId: string,
    communityId: string,
    orgUserId: string,
    otherOrgUserId: string,
  ): Promise<Chat | null> {
    return chatQueries.findDirectChat(this.db, orgId, communityId, orgUserId, otherOrgUserId);
  }

  insertChat(orgId: string, chat: Chat): Promise<Chat> {
    return chatQueries.insertChat(this.db, this.logger, orgId, chat);
  }

  updateChat(
    orgId: string,
    id: string,
    patch: Partial<Pick<Chat, "status" | "lockedAt" | "lockedBy">>,
  ): Promise<Chat | null> {
    return chatQueries.updateChat(this.db, orgId, id, patch);
  }

  findChat(orgId: string, id: string): Promise<Chat | null> {
    return chatQueries.findChat(this.db, orgId, id);
  }

  listChatsForUser(
    orgId: string,
    communityId: string,
    orgUserId: string,
    query: ChatListQuery & { seesDeleted: boolean },
  ): Promise<Page<ChatInboxRow>> {
    return chatQueries.listChatsForUser(this.db, orgId, communityId, orgUserId, query);
  }

  chatInboxRow(orgId: string, chatId: string, orgUserId: string): Promise<ChatInboxRow | null> {
    return chatQueries.chatInboxRow(this.db, orgId, chatId, orgUserId);
  }

  activeChatParticipants(orgId: string, chatId: string): Promise<string[]> {
    return chatQueries.activeChatParticipants(this.db, orgId, chatId);
  }

  chatUnreadSummary(
    orgId: string,
    communityId: string,
    orgUserId: string,
    at: Date,
  ): Promise<ChatUnreadSummary> {
    return chatQueries.chatUnreadSummary(this.db, orgId, communityId, orgUserId, at);
  }

  chatMemberStates(
    orgId: string,
    communityId: string,
    orgUserIds: string[],
    at: Date,
  ): Promise<ChatMemberStates[]> {
    return chatQueries.chatMemberStates(this.db, orgId, communityId, orgUserIds, at);
  }

  findMessageByClientId(
    orgId: string,
    chatId: string,
    orgUserId: string,
    clientId: string,
  ): Promise<Message | null> {
    return chatQueries.findMessageByClientId(this.db, orgId, chatId, orgUserId, clientId);
  }

  chatParticipants(orgId: string, chatId: string): Promise<ChatUser[]> {
    return chatQueries.chatParticipants(this.db, orgId, chatId);
  }

  joinChat(orgId: string, user: ChatUser): Promise<void> {
    return chatQueries.joinChat(this.db, orgId, user);
  }

  markLeftChat(orgId: string, chatId: string, orgUserId: string, leftAt: Date): Promise<void> {
    return chatQueries.markLeftChat(this.db, orgId, chatId, orgUserId, leftAt);
  }

  setChatRead(
    orgId: string,
    chatId: string,
    orgUserId: string,
    messageId: string,
  ): Promise<boolean> {
    return chatQueries.setChatRead(this.db, orgId, chatId, orgUserId, messageId);
  }

  chatUnreadFor(orgId: string, chatId: string, orgUserId: string): Promise<ChatUnread> {
    return chatQueries.chatUnreadFor(this.db, orgId, chatId, orgUserId);
  }

  insertMessage(orgId: string, message: Message): Promise<Message> {
    return chatQueries.insertMessage(this.db, this.logger, orgId, message);
  }

  updateMessage(
    orgId: string,
    id: string,
    patch: Partial<Pick<Message, "body" | "editedAt" | "deletedAt">>,
  ): Promise<Message | null> {
    return chatQueries.updateMessage(this.db, orgId, id, patch);
  }

  findMessage(orgId: string, id: string): Promise<Message | null> {
    return chatQueries.findMessage(this.db, orgId, id);
  }

  listMessages(orgId: string, chatId: string, query: MessagePageQuery): Promise<Page<Message>> {
    return chatQueries.listMessages(this.db, orgId, chatId, query);
  }

  attachToMessage(
    orgId: string,
    communityId: string,
    messageId: string,
    assetIds: string[],
  ): Promise<void> {
    return chatQueries.attachToMessage(this.db, orgId, communityId, messageId, assetIds);
  }

  messageAttachmentsOf(orgId: string, messageIds: string[]): Promise<Record<string, string[]>> {
    return chatQueries.messageAttachmentsOf(this.db, orgId, messageIds);
  }

  setMessageReaction(
    orgId: string,
    communityId: string,
    messageId: string,
    orgUserId: string,
    emoji: ReactionEmoji | null,
  ): Promise<ReactionChange> {
    return chatQueries.setMessageReaction(this.db, orgId, communityId, messageId, orgUserId, emoji);
  }

  messageReactionsOf(
    orgId: string,
    messageIds: string[],
    viewerId: string,
  ): Promise<Record<string, MessageReactions>> {
    return chatQueries.messageReactionsOf(this.db, orgId, messageIds, viewerId);
  }

  blockMember(
    orgId: string,
    communityId: string,
    blockerOrgUserId: string,
    blockedOrgUserId: string,
  ): Promise<void> {
    return chatQueries.blockMember(this.db, orgId, communityId, blockerOrgUserId, blockedOrgUserId);
  }

  unblockMember(
    orgId: string,
    communityId: string,
    blockerOrgUserId: string,
    blockedOrgUserId: string,
  ): Promise<void> {
    return chatQueries.unblockMember(
      this.db,
      orgId,
      communityId,
      blockerOrgUserId,
      blockedOrgUserId,
    );
  }

  isBlocked(orgId: string, communityId: string, a: string, b: string): Promise<boolean> {
    return chatQueries.isBlocked(this.db, orgId, communityId, a, b);
  }

  anyBlockedAmong(orgId: string, communityId: string, orgUserIds: string[]): Promise<boolean> {
    return chatQueries.anyBlockedAmong(this.db, orgId, communityId, orgUserIds);
  }

  blockedWith(
    orgId: string,
    communityId: string,
    orgUserId: string,
    otherIds: string[],
  ): Promise<string[]> {
    return chatQueries.blockedWith(this.db, orgId, communityId, orgUserId, otherIds);
  }

  insertMessageFlag(orgId: string, flag: MessageFlag): Promise<MessageFlag | null> {
    return chatQueries.insertMessageFlag(this.db, orgId, flag);
  }

  findMessageFlag(
    orgId: string,
    messageId: string,
    orgUserId: string,
  ): Promise<MessageFlag | null> {
    return chatQueries.findMessageFlag(this.db, orgId, messageId, orgUserId);
  }

  listOpenMessageFlagsOn(orgId: string, messageIds: string[]): Promise<MessageFlag[]> {
    return chatQueries.listOpenMessageFlagsOn(this.db, orgId, messageIds);
  }

  flaggedMessageCount(orgId: string, communityId: string): Promise<number> {
    return chatQueries.flaggedMessageCount(this.db, orgId, communityId);
  }

  messagesByIds(orgId: string, ids: string[]): Promise<Message[]> {
    return chatQueries.messagesByIds(this.db, orgId, ids);
  }

  chatSummaries(
    orgId: string,
    chatIds: string[],
  ): Promise<{ chat: Chat; participantIds: string[] }[]> {
    return chatQueries.chatSummaries(this.db, orgId, chatIds);
  }

  resolveOpenFlagsForChat(
    orgId: string,
    chatId: string,
    resolved: { resolvedAt: Date; resolvedBy: string; resolution: MessageFlagResolution },
  ): Promise<void> {
    return chatQueries.resolveOpenFlagsForChat(this.db, orgId, chatId, resolved);
  }

  resolveMessageFlags(
    orgId: string,
    messageId: string,
    resolved: { resolvedAt: Date; resolvedBy: string; resolution: MessageFlagResolution },
  ): Promise<void> {
    return chatQueries.resolveMessageFlags(this.db, orgId, messageId, resolved);
  }

  upsertSubscription(orgId: string, subscription: Subscription): Promise<void> {
    return subscriptionQueries.upsertSubscription(this.db, this.logger, orgId, subscription);
  }

  removeSubscription(
    orgId: string,
    orgUserId: string,
    itemType: SubscriptionItemType,
    itemId: string,
  ): Promise<void> {
    return subscriptionQueries.removeSubscription(this.db, orgId, orgUserId, itemType, itemId);
  }

  subscriptionsForViewer(
    orgId: string,
    orgUserId: string,
    itemType: SubscriptionItemType,
    itemIds: string[],
  ): Promise<Subscription[]> {
    return subscriptionQueries.subscriptionsForViewer(this.db, orgId, orgUserId, itemType, itemIds);
  }

  subscriptionsOfItem(
    orgId: string,
    itemType: SubscriptionItemType,
    itemId: string,
  ): Promise<Subscription[]> {
    return subscriptionQueries.subscriptionsOfItem(this.db, orgId, itemType, itemId);
  }

  followerIds(orgId: string, postId: string): Promise<string[]> {
    return subscriptionQueries.followerIds(this.db, orgId, postId);
  }

  mutedAmong(
    orgId: string,
    itemType: SubscriptionItemType,
    itemId: string,
    orgUserIds: string[],
    at: Date,
  ): Promise<string[]> {
    return subscriptionQueries.mutedAmong(this.db, orgId, itemType, itemId, orgUserIds, at);
  }

  mentionsOfItem(orgId: string, itemType: MentionItemType, itemId: string): Promise<string[]> {
    return mentionQueries.mentionsOfItem(this.db, orgId, itemType, itemId);
  }

  mentionsForItems(
    orgId: string,
    itemType: MentionItemType,
    itemIds: string[],
  ): Promise<Record<string, string[]>> {
    return mentionQueries.mentionsForItems(this.db, orgId, itemType, itemIds);
  }

  syncMentions(
    orgId: string,
    itemType: MentionItemType,
    itemId: string,
    orgUserIds: string[],
    at: Date,
  ): Promise<string[]> {
    return mentionQueries.syncMentions(
      this.db,
      this.logger,
      orgId,
      itemType,
      itemId,
      orgUserIds,
      at,
    );
  }

  removeMentions(orgId: string, itemType: MentionItemType, itemId: string): Promise<void> {
    return mentionQueries.removeMentions(this.db, orgId, itemType, itemId);
  }

  listDigestRuns(): Promise<DigestRun[]> {
    return digestRunQueries.listDigestRuns(this.db);
  }

  advanceDigestRun(orgId: string, communityId: string, dueAt: Date): Promise<boolean> {
    return digestRunQueries.advanceDigestRun(this.db, this.logger, orgId, communityId, dueAt);
  }
}
translateDbErrors(DrizzleDiscussionRepository);
