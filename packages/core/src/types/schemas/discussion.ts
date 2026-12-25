import { z } from 'zod';
import { assetKindSchema } from './assets.js';
import { emailSchema, idSchema, jsonValueSchema, pageSchema } from './shared.js';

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
    orgUserId: idSchema.nullable(),
    body: z.string(),
    status: commentStatusSchema,
    removedBy: idSchema.nullable(),
    editedAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type Comment = z.output<typeof commentSchema>;
export type CommentInput = z.input<typeof commentSchema>;

export const commentAuthorSchema = z
  .object({
    id: idSchema.describe('The org user id: the person in this organization.'),
    firstName: z
      .string()
      .nullable()
      .describe(
        "For an invited person, the first name on the organization's own invite. Null when not set.",
      ),
    lastName: z
      .string()
      .nullable()
      .describe(
        "For an invited person, the last name on the organization's own invite. Null when not set.",
      ),
    displayName: z
      .string()
      .nullable()
      .describe(
        "The name to show: the display name the person set, else their first and last name. For an invited person, the first and last name on the organization's own invite. Null when none is set.",
      ),
    headline: z
      .string()
      .nullable()
      .describe('The headline on their profile. Null for an invited person and when not set.'),
    image: z
      .string()
      .nullable()
      .describe(
        'The public URL of the profile photo the person set in this organization. Null for an invited person and when no photo is set.',
      ),
    imageAssetId: idSchema
      .nullable()
      .describe(
        'The asset of the profile photo the person set in this organization. Null without one.',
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

export const mentionListItemSchema = z
  .object({
    orgUserId: idSchema,
    name: z.string(),
  })
  .strict();
export type MentionListItem = z.output<typeof mentionListItemSchema>;

export const flagListItemSchema = z
  .object({
    id: idSchema.describe('The flag id.'),
    reporter: commentAuthorSchema.describe(
      'The person who raised the flag, with the badge of their role where the flagged item is.',
    ),
    reason: z
      .string()
      .describe('What the person wrote when they raised it. Empty when they gave none.'),
    createdAt: z.coerce.date().describe('When the flag was raised.'),
  })
  .strict();
export type FlagListItem = z.output<typeof flagListItemSchema>;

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

export const commentListItemSchema = z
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
    author: commentAuthorSchema
      .nullable()
      .describe(
        "The person who wrote it. `team` and `roleName` are their badge on the comment's course or community. Null when the person was removed from the organization.",
      ),
    body: z
      .string()
      .nullable()
      .describe(
        'The text. Null for a removed comment: its text is read only through the moderation list (`listComments`).',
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
      .array(mentionListItemSchema)
      .describe(
        'The people the body mentions as `<@orgUserId>`, with the name to show for each. Empty for a removed comment.',
      ),
    editedAt: z.coerce
      .date()
      .nullable()
      .describe('When the author last edited the text. Null when never.'),
    createdAt: z.coerce.date().describe('When it was written.'),
    updatedAt: z.coerce.date().describe('When it last changed.'),
  })
  .strict();
export type CommentListItem = z.output<typeof commentListItemSchema>;

export const commentDetailSchema = commentListItemSchema;
export type CommentDetail = z.output<typeof commentDetailSchema>;

export const commentModerationItemSchema = commentListItemSchema
  .extend({
    authorEmail: emailSchema
      .nullable()
      .describe(
        "The author's email, for moderators only. For an invited author, the email on the organization's own invite. Null when the author was removed from the organization, and for an invited author whose invite is gone.",
      ),
    body: z.string().describe('The text, also when the comment is removed.'),
    mentions: z
      .array(mentionListItemSchema)
      .describe(
        'The people the body mentions as `<@orgUserId>`, with the name to show for each, also when the comment is removed.',
      ),
    flags: z
      .array(flagListItemSchema)
      .describe('The open flags on the comment, oldest first. Empty when it has none.'),
  })
  .strict();
export type CommentModerationItem = z.output<typeof commentModerationItemSchema>;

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

export const subscriptionDetailSchema = z
  .object({
    state: subscriptionStateSchema,
    mutedUntil: z.coerce
      .date()
      .nullable()
      .describe('When a mute ends. Null for a mute without an end, and when following.'),
  })
  .strict();
export type SubscriptionDetail = z.output<typeof subscriptionDetailSchema>;

export const postStatusSchema = z.enum(['draft', 'scheduled', 'pending', 'published', 'removed']);
export type PostStatus = z.infer<typeof postStatusSchema>;

export const postSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    communityId: idSchema,
    spaceId: idSchema,
    orgUserId: idSchema.nullable(),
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
    url: z
      .string()
      .describe(
        'A signed link that expires. An image, video, audio file or PDF opens in place; any other file downloads under `filename`.',
      ),
    kind: assetKindSchema,
    filename: z.string().describe('The name the file was uploaded under.'),
    size: z.number().int().min(0).describe('The size of the file in bytes.'),
  })
  .strict();
export type PostAsset = z.output<typeof postAssetSchema>;

export const postSpaceRefSchema = z
  .object({
    id: idSchema,
    name: z.string(),
  })
  .strict();
export type PostSpaceRef = z.output<typeof postSpaceRefSchema>;

export const postListItemSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    communityId: idSchema,
    spaceId: idSchema,
    space: postSpaceRefSchema.describe('The space the post is in.'),
    orgUserId: idSchema
      .nullable()
      .describe(
        'The org user id of the author. Null when the person was removed from the organization.',
      ),
    author: commentAuthorSchema
      .nullable()
      .describe(
        'The author. `team` and `roleName` are the badge of their role on the community, or of their org role when they hold none there; an invited author has no names, headline or photo. Null when the person was removed from the organization.',
      ),
    topicId: idSchema
      .nullable()
      .describe("One of the space's topics. Null when the post is under no topic."),
    title: z.string(),
    body: z
      .string()
      .describe(
        "The post's text, in the installation's body format. A mention reads `<@orgUserId>`; `mentions` names the people.",
      ),
    extra: jsonValueSchema.describe('Free-form JSON the author stored with the post.'),
    coverAssetId: idSchema.nullable().describe('The cover image. Null when the post has none.'),
    coverUrl: z
      .string()
      .nullable()
      .describe(
        'A URL of the cover image: public while the post is published, a signed link that expires otherwise. Null when the post has no cover or the image is not ready.',
      ),
    status: postStatusSchema.describe(
      '`draft`: kept by the author. `scheduled`: submitted at `scheduledAt`. `pending`: awaiting review by a moderator. `published`: in the feeds. `removed`: taken down by the author or a moderator.',
    ),
    scheduledAt: z.coerce
      .date()
      .nullable()
      .describe('When a scheduled post is submitted. Null in every other status.'),
    publishedAt: z.coerce
      .date()
      .nullable()
      .describe('When the post was last published. Null until it is published.'),
    removedBy: idSchema
      .nullable()
      .describe('The org user id of whoever removed the post. Null unless it is removed.'),
    pinned: z.boolean().describe('Pinned posts lead the `pinned` sort.'),
    commentsClosed: z
      .boolean()
      .nullable()
      .describe(
        "`true`: nobody can comment. `false`: comments are open. Null: the space's comments setting applies.",
      ),
    reactionsEnabled: z
      .boolean()
      .nullable()
      .describe(
        "`true` or `false` overrides the space's reactions setting for this post. Null: the space's setting applies.",
      ),
    assets: z
      .record(idSchema, postAssetSchema)
      .describe(
        'The files the body shows, keyed by asset id, each with a signed link that expires. A file that is not ready is left out.',
      ),
    reactions: reactionCountsSchema.describe('How many people reacted with each emoji.'),
    viewerReaction: reactionEmojiSchema
      .nullable()
      .describe("The caller's own reaction. Null when they have not reacted."),
    commentCount: z.number().int().min(0).describe('How many published comments the post has.'),
    subscription: subscriptionDetailSchema
      .nullable()
      .describe(
        "The caller's follow or mute on the post. Null when they have neither, and once a mute has run out.",
      ),
    bookmarked: z.boolean().describe('Whether the caller bookmarked the post.'),
    mentions: z
      .array(mentionListItemSchema)
      .describe('The people the title and body mention, each with the name to show for them.'),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type PostListItem = z.output<typeof postListItemSchema>;

export const postDetailSchema = postListItemSchema;
export type PostDetail = z.output<typeof postDetailSchema>;

export const postsSortSchema = z.enum([
  'pinned',
  'publishedAt',
  '-publishedAt',
  'createdAt',
  '-createdAt',
  'bookmarkedAt',
  '-bookmarkedAt',
  'flaggedAt',
  '-flaggedAt',
]);
export type PostsSort = z.infer<typeof postsSortSchema>;

export const postsQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    sort: postsSortSchema.optional(),
    spaceId: idSchema.optional(),
    topicId: idSchema.optional(),
    author: z.string().optional(),
    bookmarked: z.boolean().optional(),
    status: z.array(postStatusSchema).optional(),
    flagged: z.boolean().optional(),
  })
  .strict();
export type PostsQuery = z.infer<typeof postsQuerySchema>;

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
    orgUserId: idSchema.describe('The org user id of the person who raised the flag.'),
    reason: z.string().describe('What the reporter wrote. Empty when they gave no reason.'),
    resolvedAt: z.coerce
      .date()
      .nullable()
      .describe('When a moderator closed the flag. Null while it is open.'),
    resolution: postFlagResolutionSchema
      .nullable()
      .describe(
        '`dismissed`: closed with the post left up. `removed`: closed because the post was removed. Null while the flag is open.',
      ),
    resolvedBy: idSchema
      .nullable()
      .describe('The org user id of the moderator who closed the flag. Null while it is open.'),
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
    orgUserId: idSchema.nullable(),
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
    orgUserId: idSchema
      .nullable()
      .describe(
        'The org user id of the sender. Null when the person was removed from the organization.',
      ),
    body: z
      .string()
      .describe(
        'The text, with each mention as a `<@orgUserId>` token. Empty for a message of only attachments, and for a deleted message: `deletedAt` tells them apart, and a moderator reads a flagged deleted message through the flags list.',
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
    sender: commentAuthorSchema
      .nullable()
      .describe(
        'The sender: name, profile photo and, when they are team in the community, the name of their role there. Null when the person was removed from the organization.',
      ),
    attachments: z
      .array(messageFileSchema)
      .describe(
        'The ready images attached to the message, in the order they were attached. Empty for a deleted message.',
      ),
    reactions: reactionCountsSchema.describe(
      'How many people reacted with each emoji. An emoji nobody used is absent.',
    ),
    viewerReaction: reactionEmojiSchema
      .nullable()
      .describe("The caller's own reaction to the message. Null when they have none."),
    mentions: z
      .array(mentionListItemSchema)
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

export const chatStateSchema = z
  .object({
    chatId: idSchema,
    unread: z.number().int().min(0).describe("The caller's unread messages in the chat."),
    lastReadMessageId: idSchema
      .nullable()
      .describe('The last message the caller read. Null before the first.'),
    subscription: subscriptionDetailSchema
      .nullable()
      .describe(
        "The caller's subscription to the chat. Null when following with no mute, and once a mute has lapsed.",
      ),
  })
  .strict();
export type ChatState = z.output<typeof chatStateSchema>;

export const chatStatesSchema = z
  .object({
    unread: chatUnreadSummarySchema,
    chats: z
      .array(chatStateSchema)
      .describe("The caller's state in each chat they are in in the community, by chat id."),
  })
  .strict();
export type ChatStates = z.output<typeof chatStatesSchema>;

export const chatLastMessageSchema = z
  .object({
    id: idSchema,
    orgUserId: idSchema
      .nullable()
      .describe(
        'The org user id of the sender. Null when the person was removed from the organization.',
      ),
    body: z
      .string()
      .describe(
        'The text. Empty for a message of only attachments, and for a deleted message: `deletedAt` tells them apart.',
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
      '`pending` for a direct chat that is a message request not yet answered, `closed` for a message request its recipient declined, `open` otherwise. Nobody can send in a closed chat.',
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
        'The people in the chat now, the caller included, ordered by org user id, compared byte by byte. Each has their name, profile photo and, when they are team in the community, the name of their role there. A person who left the chat is absent.',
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
    subscription: subscriptionDetailSchema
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

export const chatsPageSchema = pageSchema(chatListItemSchema).extend(chatUnreadSummarySchema.shape);
export type ChatsPage = z.output<typeof chatsPageSchema>;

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

export const blockListItemSchema = z
  .object({
    person: commentAuthorSchema.describe(
      'The person you blocked, with their name, profile photo and, when they are team in the community, the name of their role there.',
    ),
    createdAt: z.coerce.date().describe('When you blocked them.'),
  })
  .strict();
export type BlockListItem = z.output<typeof blockListItemSchema>;

export const blocksQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
  })
  .strict();
export type BlocksQuery = z.infer<typeof blocksQuerySchema>;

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
  chatStateSchema.extend({ type: z.literal('chat.state') }).strict(),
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

export const flagItemTypeSchema = z.enum(['post', 'comment', 'message']);
export type FlagItemType = z.infer<typeof flagItemTypeSchema>;

const flaggedItemAuthor = commentAuthorSchema
  .nullable()
  .describe(
    'The person who wrote the flagged item, with the badge of their role on the community. Null when the person was removed from the organization.',
  );

const flaggedItemMentions = z
  .array(mentionListItemSchema)
  .describe(
    'The people the body mentions as `<@orgUserId>`, with the name to show for each, in the order they were first mentioned.',
  );

const flaggedItemFields = {
  flags: z.array(flagListItemSchema).min(1).describe('Every open flag on the item, oldest first.'),
  flaggedAt: z.coerce.date().describe('When the oldest open flag on the item was raised.'),
};

export const flaggedPostSchema = z
  .object({
    type: z.literal('post'),
    item: z
      .object({
        id: idSchema.describe('The post id; the post commands take it.'),
        title: z.string(),
        body: z.string(),
        status: postStatusSchema,
        author: flaggedItemAuthor,
        mentions: flaggedItemMentions,
        createdAt: z.coerce.date(),
      })
      .strict()
      .describe('The flagged post.'),
    space: postSpaceRefSchema.describe('The space the post is in.'),
    ...flaggedItemFields,
  })
  .strict();

export const flaggedCommentSchema = z
  .object({
    type: z.literal('comment'),
    item: z
      .object({
        id: idSchema.describe('The comment id; the comment commands take it.'),
        postId: idSchema.describe('The post the comment is on.'),
        postTitle: z.string(),
        body: z.string().describe('The text of the comment, also when the comment is removed.'),
        status: commentStatusSchema,
        author: flaggedItemAuthor,
        mentions: flaggedItemMentions,
        createdAt: z.coerce.date(),
      })
      .strict()
      .describe('The flagged comment on a post.'),
    space: postSpaceRefSchema.describe('The space of the post the comment is on.'),
    ...flaggedItemFields,
  })
  .strict();

export const flaggedMessageSchema = z
  .object({
    type: z.literal('message'),
    item: z
      .object({
        id: idSchema.describe('The message id; the message commands take it.'),
        body: z.string().describe('The text of the message, also when the message is deleted.'),
        deletedAt: z.coerce
          .date()
          .nullable()
          .describe('When the sender deleted the message. Null while it stands.'),
        attachments: z
          .array(messageFileSchema)
          .describe(
            'The files attached to the message, in the order they were attached, each with a signed link that expires. A file that is not ready is left out.',
          ),
        author: flaggedItemAuthor,
        mentions: flaggedItemMentions,
        createdAt: z.coerce.date(),
      })
      .strict()
      .describe('The flagged chat message.'),
    chat: z
      .object({
        id: idSchema.describe('The chat id; the lock and unlock commands take it.'),
        kind: chatKindSchema.describe('`direct`: between two people. `group`: several people.'),
        lockedAt: z.coerce
          .date()
          .nullable()
          .describe('When a moderator locked the chat. Null while it is not locked.'),
        participantCount: z
          .number()
          .int()
          .min(0)
          .describe('How many people are in the chat now; people who left do not count.'),
      })
      .strict()
      .describe('The chat the message is in.'),
    ...flaggedItemFields,
  })
  .strict();

export const flaggedItemSchema = z.discriminatedUnion('type', [
  flaggedPostSchema,
  flaggedCommentSchema,
  flaggedMessageSchema,
]);
export type FlaggedItem = z.output<typeof flaggedItemSchema>;

export const flagCountsSchema = z
  .object({
    post: z.number().int().min(0).describe('Posts with at least one open flag.'),
    comment: z.number().int().min(0).describe('Comments with at least one open flag.'),
    message: z.number().int().min(0).describe('Messages with at least one open flag.'),
  })
  .strict();
export type FlagCounts = z.output<typeof flagCountsSchema>;

export const flagsPageSchema = pageSchema(flaggedItemSchema)
  .extend({
    total: z
      .number()
      .int()
      .min(0)
      .describe('How many flagged items match the filters, over every page.'),
    counts: flagCountsSchema.describe(
      'How many posts, comments and messages of the community carry at least one open flag, counted the same way as `total`. `spaceId` narrows the figures; `type`, `itemId` and the page do not.',
    ),
  })
  .describe('One row per flagged item, with every open flag on it.');
export type FlagsPage = z.output<typeof flagsPageSchema>;

export const flagsQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    type: flagItemTypeSchema.optional(),
    spaceId: idSchema.optional(),
    itemId: idSchema.optional(),
  })
  .strict();
export type FlagsQuery = z.infer<typeof flagsQuerySchema>;
