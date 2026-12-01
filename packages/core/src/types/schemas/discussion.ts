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
    id: idSchema,
    firstName: z.string().nullable(),
    lastName: z.string().nullable(),
    displayName: z.string().nullable(),
    headline: z.string().nullable(),
    image: z.string().nullable(),
    imageAssetId: idSchema.nullable(),
    imageUrl: z.string().nullable(),
    team: z.boolean(),
    roleName: z.string().nullable(),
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

export const commentFlagSchema = z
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
export type CommentFlag = z.output<typeof commentFlagSchema>;
export type CommentFlagInput = z.input<typeof commentFlagSchema>;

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

export const flagViewSchema = z
  .object({
    id: idSchema.describe('The flag id.'),
    reporter: commentAuthorSchema.describe('The person who raised the flag.'),
    reason: z
      .string()
      .describe('What the person wrote when they raised it. Empty when they gave none.'),
    createdAt: z.coerce.date().describe('When the flag was raised.'),
  })
  .strict();
export type FlagView = z.output<typeof flagViewSchema>;

export const commentActivitySchema = z
  .object({
    id: idSchema.describe('The activity id.'),
    title: z.string().describe("The activity's title. Empty when it has none."),
    courseId: idSchema.describe('The course the activity is in.'),
    courseTitle: z.string().describe("That course's title."),
  })
  .strict();
export type CommentActivity = z.output<typeof commentActivitySchema>;

export const commentPostSchema = z
  .object({
    id: idSchema.describe('The post id.'),
    title: z.string().describe("The post's title."),
    spaceId: idSchema.describe('The space the post is in.'),
    communityId: idSchema.describe('The community that space belongs to.'),
  })
  .strict();
export type CommentPost = z.output<typeof commentPostSchema>;

export const commentViewSchema = z
  .object({
    id: idSchema.describe('The comment id.'),
    parentId: idSchema
      .nullable()
      .describe(
        'The top-level comment this one replies to. Null for a top-level comment. Replies nest one level.',
      ),
    activity: commentActivitySchema
      .nullable()
      .describe('The activity the comment is on, with its course. Null for a comment on a post.'),
    post: commentPostSchema
      .nullable()
      .describe(
        'The post the comment is on, with its space and community. Null for a comment on an activity.',
      ),
    author: commentAuthorSchema.describe(
      "The person who wrote it. `team` and `roleName` are their badge on the comment's course or community.",
    ),
    authorEmail: emailSchema
      .nullable()
      .describe(
        "The author's email, for a caller who holds `courses:moderate` on the course of a comment on an activity. Null for everyone else and for a comment on a post. For an invited author, the email on the organization's own invite.",
      ),
    body: z
      .string()
      .nullable()
      .describe(
        'The text. Null for a removed comment, unless the caller moderates where the comment is.',
      ),
    status: commentStatusSchema.describe(
      '`pending`: awaiting review, served to its author and to moderators only. `published`: served to everyone who can read where it is. `removed`: taken down; served without its body.',
    ),
    removedBy: commentAuthorSchema
      .nullable()
      .describe(
        'Who removed it, the author or a moderator. Null unless the comment is removed, and when that person has left the organization.',
      ),
    reactions: reactionCountsSchema.describe(
      'How many people reacted with each emoji; an emoji nobody used is absent. Empty when reactions are off where the comment is, and for a removed comment.',
    ),
    viewerReaction: reactionEmojiSchema
      .nullable()
      .describe(
        "The caller's own reaction. Null when they have none, when reactions are off, and for a removed comment.",
      ),
    mentions: z
      .array(mentionViewSchema)
      .describe(
        'The people the body mentions as `<@orgUserId>`, with the name to show for each. Empty for a removed comment, unless the caller moderates where the comment is.',
      ),
    flags: z
      .array(flagViewSchema)
      .nullable()
      .describe(
        'The open flags on the comment, oldest first, for a caller who moderates where the comment is. Null for everyone else.',
      ),
    createdAt: z.coerce.date().describe('When it was written.'),
    updatedAt: z.coerce.date().describe('When it last changed.'),
  })
  .strict();
export type CommentView = z.output<typeof commentViewSchema>;

export const commentCountsSchema = z
  .object({
    pending: z.number().int().min(0).describe('Comments awaiting review.'),
    published: z.number().int().min(0).describe('Published comments.'),
    removed: z.number().int().min(0).describe('Removed comments.'),
    flagged: z.number().int().min(0).describe('Comments with at least one open flag.'),
  })
  .strict();
export type CommentCounts = z.infer<typeof commentCountsSchema>;

export const commentsSortSchema = z.enum([
  'createdAt',
  '-createdAt',
  'updatedAt',
  '-updatedAt',
  'status',
  '-status',
  'title',
  '-title',
]);
export type CommentsSort = z.infer<typeof commentsSortSchema>;

export const listCommentsQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    search: z.string().optional(),
    sort: commentsSortSchema.optional(),
    status: commentStatusSchema.optional(),
    flagged: z.boolean().optional(),
    courseId: idSchema.optional(),
    communityId: idSchema.optional(),
    activityId: idSchema.optional(),
    orgUserId: idSchema.optional(),
  })
  .strict();
export type ListCommentsQuery = z.infer<typeof listCommentsQuerySchema>;

export const commentThreadsQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
  })
  .strict();
export type CommentThreadsQuery = z.infer<typeof commentThreadsQuerySchema>;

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
    mutedUntil: z.coerce.date().nullable(),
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

export const flaggedCommentSchema = commentFlagSchema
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

export const flaggedCommentViewSchema = commentFlagSchema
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

export const messageFileSchema = z.object({ assetId: idSchema, url: z.string() }).strict();
export type MessageFile = z.output<typeof messageFileSchema>;

export const messageViewSchema = messageSchema
  .extend({
    sender: commentAuthorSchema,
    attachments: z.array(messageFileSchema),
    reactions: reactionCountsSchema,
    viewerReaction: reactionEmojiSchema.nullable(),
    mentions: z.array(mentionViewSchema),
  })
  .strict();
export type MessageView = z.output<typeof messageViewSchema>;

export const liveMessageSchema = messageViewSchema.omit({ viewerReaction: true });
export type LiveMessage = z.output<typeof liveMessageSchema>;

export const chatUnreadSummarySchema = z
  .object({
    unread: z.number().int().min(0),
    requests: z.number().int().min(0),
  })
  .strict();
export type ChatUnreadSummary = z.output<typeof chatUnreadSummarySchema>;

export const chatLastMessageSchema = z
  .object({
    id: idSchema,
    orgUserId: idSchema,
    body: z.string(),
    createdAt: z.coerce.date(),
    deletedAt: z.coerce.date().nullable(),
  })
  .strict();
export type ChatLastMessage = z.output<typeof chatLastMessageSchema>;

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
    .object({ type: z.literal('message.created'), chatId: idSchema, message: liveMessageSchema })
    .strict(),
  z
    .object({ type: z.literal('message.updated'), chatId: idSchema, message: liveMessageSchema })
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
      chat: chatSchema,
      participants: z.array(commentAuthorSchema),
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
