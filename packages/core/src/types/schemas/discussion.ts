import { z } from 'zod';
import { assetKindSchema } from './assets.js';
import { idSchema, emailSchema, jsonValueSchema } from './shared.js';

export const commentStatusSchema = z.enum(['pending', 'published', 'removed']);
export type CommentStatus = z.infer<typeof commentStatusSchema>;

export const reactionEmojiSchema = z.string();
export type ReactionEmoji = z.infer<typeof reactionEmojiSchema>;

export const reactionCountsSchema = z.record(reactionEmojiSchema, z.number().int().min(0));
export type ReactionCounts = z.infer<typeof reactionCountsSchema>;

export const commentSettingsSchema = z
  .object({
    enabled: z.boolean(),
    threaded: z.boolean(),
    requireReview: z.boolean(),
    reactions: z.boolean(),
  })
  .strict();
export type CommentSettings = z.infer<typeof commentSettingsSchema>;

export type CommentsConfig = CommentSettings;

export const activityCommentsRuleSchema = z.enum(['inherit', 'always', 'never']);
export type ActivityCommentsRule = z.infer<typeof activityCommentsRuleSchema>;

export const commentSchema = z
  .object({
    id: idSchema,
    orgId: idSchema,
    activityId: idSchema.nullable(),
    postId: idSchema.nullable(),
    communityId: idSchema.nullable(),
    parentId: idSchema.nullable(),
    orgUserId: idSchema,
    body: z.string(),
    status: commentStatusSchema,
    removedBy: idSchema.nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type Comment = z.output<typeof commentSchema>;
export type CommentInput = z.input<typeof commentSchema>;

export const commentAuthorSchema = z
  .object({
    id: idSchema.describe('The org user id: the person in this organization.'),
    firstName: z.string().nullable().describe('Null for an invited person and when not set.'),
    lastName: z.string().nullable().describe('Null for an invited person and when not set.'),
    displayName: z
      .string()
      .nullable()
      .describe(
        'The name to show: the display name the person set, else their first and last name. Null for an invited person and when neither is set.',
      ),
    headline: z
      .string()
      .nullable()
      .describe('The headline on their profile. Null for an invited person and when not set.'),
    image: z.string().nullable().describe('The same value as `imageUrl`.'),
    imageAssetId: idSchema
      .nullable()
      .describe(
        'The asset of the profile photo the person set in this organization. Null without one.',
      ),
    imageUrl: z
      .string()
      .nullable()
      .describe(
        'The public URL of the profile photo the person set in this organization. Null for an invited person and when no photo is set.',
      ),
    team: z
      .boolean()
      .describe(
        'Whether the person is team on the course or community the item belongs to: they hold a team role on it, or a team org role.',
      ),
    roleName: z
      .string()
      .nullable()
      .describe(
        'The name of their role when `team` is true: the role they hold on the course or community, else their org role. Null when `team` is false.',
      ),
  })
  .strict();
export type CommentAuthor = z.infer<typeof commentAuthorSchema>;

export const commentReactionSchema = z
  .object({
    orgId: idSchema,
    commentId: idSchema,
    orgUserId: idSchema,
    emoji: reactionEmojiSchema,
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type CommentReaction = z.output<typeof commentReactionSchema>;

export const commentFlagResolutionSchema = z.enum(['dismissed', 'removed']);
export type CommentFlagResolution = z.infer<typeof commentFlagResolutionSchema>;

export const commentReportSchema = z
  .object({
    id: idSchema,
    orgId: idSchema,
    commentId: idSchema,
    orgUserId: idSchema,
    reason: z.string(),
    resolvedAt: z.coerce.date().nullable(),
    resolution: commentFlagResolutionSchema.nullable(),
    resolvedBy: idSchema.nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type CommentReport = z.output<typeof commentReportSchema>;
export type CommentReportInput = z.input<typeof commentReportSchema>;

export const mentionItemTypeSchema = z.enum(['post', 'comment', 'message']);
export type MentionItemType = z.infer<typeof mentionItemTypeSchema>;

export const mentionSchema = z
  .object({
    orgId: idSchema,
    itemType: mentionItemTypeSchema,
    itemId: idSchema,
    orgUserId: idSchema,
    createdAt: z.coerce.date(),
  })
  .strict();
export type Mention = z.output<typeof mentionSchema>;

export const mentionViewSchema = z
  .object({
    orgUserId: idSchema,
    name: z.string(),
  })
  .strict();
export type MentionView = z.output<typeof mentionViewSchema>;

export const commentViewSchema = z
  .object({
    id: idSchema,
    activityId: idSchema.nullable(),
    postId: idSchema.nullable(),
    communityId: idSchema.nullable(),
    parentId: idSchema.nullable(),
    author: commentAuthorSchema,
    body: z.string().nullable(),
    status: commentStatusSchema,
    removedBy: commentAuthorSchema.nullable(),
    reactions: reactionCountsSchema,
    viewerReaction: reactionEmojiSchema.optional(),
    mentions: z.array(mentionViewSchema),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type CommentView = z.output<typeof commentViewSchema>;

export const commentReportSummarySchema = z
  .object({
    reporter: commentAuthorSchema,
    reason: z.string(),
    createdAt: z.coerce.date(),
  })
  .strict();
export type CommentReportSummary = z.output<typeof commentReportSummarySchema>;

export const commentListItemSchema = z
  .object({
    id: idSchema,
    parentId: idSchema.nullable(),
    activityId: idSchema,
    activityTitle: z.string(),
    courseId: idSchema,
    body: z.string(),
    status: commentStatusSchema,
    author: commentAuthorSchema,
    authorEmail: emailSchema.nullable(),
    removedBy: idSchema.nullable(),
    reports: z.array(commentReportSummarySchema),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type CommentListItem = z.output<typeof commentListItemSchema>;

export const listCommentsQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    search: z.string().optional(),
    sort: z.string().optional(),
    status: commentStatusSchema.optional(),
    reported: z.boolean().optional(),
    courseId: idSchema.optional(),
    activityId: idSchema.optional(),
    orgUserId: idSchema.optional(),
  })
  .strict();
export type ListCommentsQuery = z.infer<typeof listCommentsQuerySchema>;

export const subscriptionItemTypeSchema = z.enum(['post', 'space', 'chat']);
export type SubscriptionItemType = z.infer<typeof subscriptionItemTypeSchema>;

export const subscriptionStateSchema = z.enum(['following', 'muted']);
export type SubscriptionState = z.infer<typeof subscriptionStateSchema>;

export const subscriptionSchema = z
  .object({
    orgId: idSchema,
    orgUserId: idSchema,
    itemType: subscriptionItemTypeSchema,
    itemId: idSchema,
    state: subscriptionStateSchema,
    mutedUntil: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
  })
  .strict();
export type Subscription = z.output<typeof subscriptionSchema>;

export const subscriptionViewSchema = z
  .object({
    state: subscriptionStateSchema,
    mutedUntil: z.coerce
      .date()
      .nullable()
      .describe('When a mute ends. Null for a mute without an end, and when following.'),
  })
  .strict();
export type SubscriptionView = z.output<typeof subscriptionViewSchema>;

export const postStatusSchema = z.enum(['draft', 'scheduled', 'pending', 'published', 'removed']);
export type PostStatus = z.infer<typeof postStatusSchema>;

export const postSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    communityId: idSchema,
    spaceId: idSchema,
    orgUserId: idSchema,
    topicId: idSchema.nullable(),
    title: z.string(),
    body: z.string(),
    extra: jsonValueSchema,
    coverAssetId: idSchema.nullable(),
    status: postStatusSchema,
    scheduledAt: z.coerce.date().nullable(),
    publishedAt: z.coerce.date().nullable(),
    removedBy: idSchema.nullable(),
    pinned: z.boolean(),
    commentsClosed: z.boolean().nullable(),
    reactionsEnabled: z.boolean().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type Post = z.output<typeof postSchema>;

export const postAssetSchema = z
  .object({
    url: z.string(),
    kind: assetKindSchema,
    filename: z.string(),
    size: z.number().int().min(0),
  })
  .strict();
export type PostAsset = z.output<typeof postAssetSchema>;

export const postViewSchema = postSchema
  .extend({
    coverUrl: z.string().nullable(),
    assets: z.record(idSchema, postAssetSchema),
    author: commentAuthorSchema,
    reactions: reactionCountsSchema,
    viewerReaction: reactionEmojiSchema.nullable(),
    commentCount: z.number().int().min(0),
    subscription: subscriptionViewSchema.nullable(),
    bookmarked: z.boolean(),
    mentions: z.array(mentionViewSchema),
  })
  .strict();
export type PostView = z.output<typeof postViewSchema>;

export const flaggedCommentSchema = commentReportSchema
  .extend({
    comment: z
      .object({
        id: idSchema,
        postId: idSchema,
        spaceId: idSchema,
        body: z.string(),
        orgUserId: idSchema,
        status: commentStatusSchema,
      })
      .strict(),
  })
  .strict();
export type FlaggedComment = z.output<typeof flaggedCommentSchema>;

export const flaggedCommentViewSchema = commentReportSchema
  .extend({
    comment: flaggedCommentSchema.shape.comment.extend({ author: commentAuthorSchema }).strict(),
  })
  .strict();
export type FlaggedCommentView = z.output<typeof flaggedCommentViewSchema>;

export const postReactionSchema = z
  .object({
    orgId: idSchema,
    postId: idSchema,
    orgUserId: idSchema,
    emoji: reactionEmojiSchema,
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type PostReaction = z.output<typeof postReactionSchema>;

export const postBookmarkSchema = z
  .object({
    orgId: idSchema,
    postId: idSchema,
    orgUserId: idSchema,
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type PostBookmark = z.output<typeof postBookmarkSchema>;

export const postFlagResolutionSchema = z.enum(['dismissed', 'removed']);
export type PostFlagResolution = z.infer<typeof postFlagResolutionSchema>;

export const postFlagSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    postId: idSchema,
    orgUserId: idSchema,
    reason: z.string(),
    resolvedAt: z.coerce.date().nullable(),
    resolution: postFlagResolutionSchema.nullable(),
    resolvedBy: idSchema.nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type PostFlag = z.output<typeof postFlagSchema>;

export const chatKindSchema = z.enum(['direct', 'group']);
export type ChatKind = z.infer<typeof chatKindSchema>;

export const chatStatusSchema = z.enum(['pending', 'open', 'closed']);
export type ChatStatus = z.infer<typeof chatStatusSchema>;

export const chatSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    communityId: idSchema,
    kind: chatKindSchema,
    status: chatStatusSchema,
    createdBy: idSchema.nullable(),
    lockedAt: z.coerce.date().nullable(),
    lockedBy: idSchema.nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type Chat = z.output<typeof chatSchema>;

export const chatUserSchema = z
  .object({
    orgId: idSchema,
    communityId: idSchema,
    chatId: idSchema,
    orgUserId: idSchema,
    joinedAt: z.coerce.date(),
    leftAt: z.coerce.date().nullable(),
    lastReadMessageId: idSchema.nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type ChatUser = z.output<typeof chatUserSchema>;

export const messageSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    communityId: idSchema,
    chatId: idSchema,
    orgUserId: idSchema,
    body: z.string(),
    replyToId: idSchema.nullable(),
    clientId: z.uuid().nullable(),
    editedAt: z.coerce.date().nullable(),
    deletedAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type Message = z.output<typeof messageSchema>;

export const messageFileSchema = z
  .object({
    assetId: idSchema.describe('The uploaded image.'),
    url: z
      .string()
      .describe(
        'A signed link to the file. It stops working after a while; read the message again for a new one.',
      ),
  })
  .strict();
export type MessageFile = z.output<typeof messageFileSchema>;

export const messageListItemSchema = z
  .object({
    id: idSchema,
    communityId: idSchema.describe('The community the chat is in.'),
    chatId: idSchema,
    orgUserId: idSchema.describe('The org user id of the sender.'),
    body: z
      .string()
      .describe(
        'The text, with each mention as a `<@orgUserId>` token. Empty for a deleted message, unless the caller holds `communities:moderate` on the community.',
      ),
    replyToId: idSchema
      .nullable()
      .describe('The message in the same chat this one answers. Null when it answers none.'),
    clientId: z
      .uuid()
      .nullable()
      .describe(
        'The id the sender gave the send, to recognize a repeat. Null when none was given.',
      ),
    editedAt: z.coerce
      .date()
      .nullable()
      .describe('When the sender last edited it. Null when never.'),
    deletedAt: z.coerce
      .date()
      .nullable()
      .describe('When it was deleted. Null for a message that is up.'),
    createdAt: z.coerce.date().describe('When it was sent.'),
    updatedAt: z.coerce.date().describe('When it last changed: sent, edited or deleted.'),
    sender: commentAuthorSchema.describe(
      'The sender: name, profile photo and, when they are team in the community, the name of their role there.',
    ),
    attachments: z
      .array(messageFileSchema)
      .describe(
        'The ready images attached to the message, in the order they were attached. Empty for a deleted message, unless the caller holds `communities:moderate` on the community.',
      ),
    reactions: reactionCountsSchema.describe(
      'How many people reacted with each emoji. An emoji nobody used is absent.',
    ),
    viewerReaction: reactionEmojiSchema
      .nullable()
      .describe("The caller's own reaction to the message. Null when they have none."),
    mentions: z
      .array(mentionViewSchema)
      .describe(
        'The participants the body mentions, each with the name to show for their token, in the order they were first mentioned. Empty for a deleted message.',
      ),
  })
  .strict();
export type MessageListItem = z.output<typeof messageListItemSchema>;

export const messageDetailSchema = messageListItemSchema;
export type MessageDetail = z.output<typeof messageDetailSchema>;

export const chatUnreadSummarySchema = z
  .object({
    unread: z
      .number()
      .int()
      .min(0)
      .describe(
        "The caller's unread total in the community: the unread messages in their chats that are neither muted nor requests to them, plus one for each pending request to them.",
      ),
    requests: z
      .number()
      .int()
      .min(0)
      .describe('How many pending message requests to the caller the community holds.'),
  })
  .strict();
export type ChatUnreadSummary = z.output<typeof chatUnreadSummarySchema>;

export const chatLastMessageSchema = z
  .object({
    id: idSchema,
    orgUserId: idSchema.describe('The org user id of the sender.'),
    body: z
      .string()
      .describe(
        'The text. Empty for a deleted message, unless the caller holds `communities:moderate` on the community.',
      ),
    createdAt: z.coerce.date().describe('When it was sent.'),
    deletedAt: z.coerce
      .date()
      .nullable()
      .describe('When it was deleted. Null for a message that is up.'),
  })
  .strict();
export type ChatLastMessage = z.output<typeof chatLastMessageSchema>;

export const chatListItemSchema = z
  .object({
    id: idSchema,
    communityId: idSchema.describe('The community the chat is in.'),
    kind: chatKindSchema.describe(
      '`direct` for a chat between two people, `group` for one started with three or more.',
    ),
    status: chatStatusSchema.describe(
      '`pending` for a direct chat that is a message request not yet accepted, `open` otherwise. `closed` is not assigned by any operation.',
    ),
    createdBy: idSchema
      .nullable()
      .describe(
        'The org user id of the person who started it. Null when they left the organization.',
      ),
    lockedAt: z.coerce
      .date()
      .nullable()
      .describe('When a moderator locked it. Null for a chat that is not locked.'),
    lockedBy: idSchema
      .nullable()
      .describe('The org user id of the moderator who locked it. Null when not locked.'),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce
      .date()
      .describe(
        'When the chat last changed: a message sent, edited or deleted, a person joining or leaving, a lock. The chat list is sorted by it.',
      ),
    participants: z
      .array(commentAuthorSchema)
      .describe(
        'The people in the chat now, the caller included, ordered by org user id. Each has their name, profile photo and, when they are team in the community, the name of their role there. A person who left the chat is absent.',
      ),
    request: z
      .boolean()
      .describe(
        'True for a pending direct chat someone else started: a message request waiting for the caller to accept it.',
      ),
    lastReadMessageId: idSchema
      .nullable()
      .describe('The newest message the caller marked read. Null when they marked none.'),
    unread: z
      .number()
      .int()
      .min(0)
      .describe(
        'How many messages from other people, not deleted, were sent after the one the caller last marked read.',
      ),
    subscription: subscriptionViewSchema
      .nullable()
      .describe(
        "The caller's mute on this chat while it applies. Null when there is none or it ran out.",
      ),
    lastMessage: chatLastMessageSchema
      .nullable()
      .describe(
        'The newest message in the chat, deleted or not. Null for a chat without messages.',
      ),
  })
  .strict();
export type ChatListItem = z.output<typeof chatListItemSchema>;

export const chatDetailSchema = chatListItemSchema;
export type ChatDetail = z.output<typeof chatDetailSchema>;

export const chatsQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    requests: z.boolean().optional(),
    with: idSchema.optional(),
  })
  .strict();
export type ChatsQuery = z.infer<typeof chatsQuerySchema>;

export const messagesQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
  })
  .strict();
export type MessagesQuery = z.infer<typeof messagesQuerySchema>;

export const messageAttachmentSchema = z
  .object({
    orgId: idSchema,
    communityId: idSchema,
    messageId: idSchema,
    assetId: idSchema,
    seq: z.number().int(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type MessageAttachment = z.output<typeof messageAttachmentSchema>;

export const messageReactionSchema = z
  .object({
    orgId: idSchema,
    communityId: idSchema,
    messageId: idSchema,
    orgUserId: idSchema,
    emoji: reactionEmojiSchema,
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type MessageReaction = z.output<typeof messageReactionSchema>;

export const messageFlagResolutionSchema = z.enum(['dismissed', 'deleted', 'locked']);
export type MessageFlagResolution = z.infer<typeof messageFlagResolutionSchema>;

export const messageFlagSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    communityId: idSchema,
    messageId: idSchema,
    orgUserId: idSchema,
    reason: z.string(),
    resolvedAt: z.coerce.date().nullable(),
    resolution: messageFlagResolutionSchema.nullable(),
    resolvedBy: idSchema.nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type MessageFlag = z.output<typeof messageFlagSchema>;

export const blockedUserSchema = z
  .object({
    orgId: idSchema,
    communityId: idSchema,
    blockerOrgUserId: idSchema,
    blockedOrgUserId: idSchema,
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type BlockedUser = z.output<typeof blockedUserSchema>;

export const digestRunSchema = z
  .object({
    orgId: idSchema,
    communityId: idSchema,
    lastDueAt: z.coerce.date(),
  })
  .strict();
export type DigestRun = z.output<typeof digestRunSchema>;

export const chatLiveEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready'), heartbeatMs: z.number().int() }).strict(),
  z
    .object({ type: z.literal('message.created'), chatId: idSchema, message: messageDetailSchema })
    .strict(),
  z
    .object({ type: z.literal('message.updated'), chatId: idSchema, message: messageDetailSchema })
    .strict(),
  z
    .object({
      type: z.literal('message.deleted'),
      chatId: idSchema,
      messageId: idSchema,
      deletedAt: z.coerce.date(),
    })
    .strict(),
  z
    .object({
      type: z.literal('message.reactions'),
      chatId: idSchema,
      messageId: idSchema,
      reactions: reactionCountsSchema,
      orgUserId: idSchema,
      reaction: reactionEmojiSchema.nullable(),
    })
    .strict(),
  z
    .object({
      type: z.literal('chat.updated'),
      chatId: idSchema,
      chat: chatDetailSchema,
    })
    .strict(),
  z.object({ type: z.literal('chat.removed'), chatId: idSchema }).strict(),
  z
    .object({
      type: z.literal('chat.state'),
      chatId: idSchema,
      unread: z.number().int().min(0),
      lastReadMessageId: idSchema.nullable(),
      subscription: subscriptionViewSchema.nullable(),
    })
    .strict(),
  chatUnreadSummarySchema.extend({ type: z.literal('unread') }).strict(),
  z
    .object({
      type: z.literal('typing'),
      chatId: idSchema,
      orgUserId: idSchema,
      until: z.coerce.date(),
    })
    .strict(),
  z.object({ type: z.literal('resync') }).strict(),
  z.object({ type: z.literal('closed'), reason: z.enum(['shutdown']) }).strict(),
]);
export type ChatLiveEvent = z.output<typeof chatLiveEventSchema>;
