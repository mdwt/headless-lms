import { z } from 'zod';
import type {
  FlagsQuery as DomainFlagsQuery,
  PostsQuery as DomainPostsQuery,
} from '@headless-lms/core/types';
import {
  boundedJsonSchema,
  flagCountsSchema,
  flagItemTypeSchema,
  flaggedItemSchema,
  idSchema,
  postDetailSchema,
  postFlagResolutionSchema,
  postFlagSchema,
  postListItemSchema,
  postStatusSchema,
  postsSortSchema,
} from '@headless-lms/core/schemas';
import { CommentView } from './discussion.js';
import {
  DateTimeInput,
  PageQuery,
  manyOf,
  paginated,
  queryBoolean,
  type Matches,
} from './shared.js';

export const PostListItem = postListItemSchema;
export type PostListItem = z.infer<typeof PostListItem>;

export const PostDetail = postDetailSchema;
export type PostDetail = z.infer<typeof PostDetail>;

export const PostFlag = postFlagSchema;
export const PostsPage = paginated(PostListItem);
export type PostsPage = z.infer<typeof PostsPage>;
export const PostIdParam = z.object({ postId: z.string().describe('The post id.') });

export const PostsQuery = PageQuery.extend({
  sort: postsSortSchema
    .optional()
    .describe(
      '`pinned` when absent: pinned posts first, then newest published first, posts never published last. `publishedAt`: oldest published first, posts never published last. `createdAt`: oldest created first. `bookmarkedAt`: when the caller bookmarked the post, oldest first, posts they did not bookmark last. `flaggedAt`: when the oldest open flag was raised, oldest first, posts without one last; requires `communities:moderate` on the community, 403 otherwise. Put `-` in front of any of the last four for the reverse order.',
    ),
  spaceId: idSchema
    .optional()
    .describe(
      'Keeps the posts in this space. A space the caller cannot open, or of another community, keeps none.',
    ),
  topicId: idSchema.optional().describe("Keeps the posts under this topic of a space's topics."),
  author: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .optional()
    .describe(
      "Keeps the posts by one person: `me` for the caller, or an org user id. With `me` the list holds the caller's drafts, scheduled, pending and removed posts as well as the published ones.",
    ),
  bookmarked: queryBoolean()
    .optional()
    .describe(
      '`true` keeps the posts the caller bookmarked, `false` the ones they did not. Omit for both.',
    ),
  status: manyOf(postStatusSchema)
    .optional()
    .describe(
      'Keeps the posts in one of these statuses. Repeat the parameter or separate the values with commas. Omit for every status the caller may see. `published` is open to every reader of the space; `pending` and `removed` to the author and to holders of `communities:moderate` on the community; `draft` and `scheduled` to the author only. A status the caller may not see keeps no post of other people.',
    ),
  flagged: queryBoolean()
    .optional()
    .describe(
      '`true` keeps the posts with at least one open flag, `false` the ones with none. Requires `communities:moderate` on the community; 403 otherwise.',
    ),
}).strict();
export type PostsQuery = z.infer<typeof PostsQuery>;
type _PostsQueryMatches = Matches<DomainPostsQuery, PostsQuery>;

export const FlaggedItem = flaggedItemSchema;
export type FlaggedItem = z.infer<typeof FlaggedItem>;

export const FlagsPage = paginated(FlaggedItem)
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
export type FlagsPage = z.infer<typeof FlagsPage>;

export const FlagsQuery = PageQuery.extend({
  type: flagItemTypeSchema
    .optional()
    .describe('Keeps one kind of flagged item: `post`, `comment` or `message`.'),
  spaceId: idSchema
    .optional()
    .describe(
      'Keeps the flagged posts in this space and the flagged comments on those posts. A message is in no space, so no message is kept.',
    ),
  itemId: idSchema
    .optional()
    .describe(
      'Keeps one item: the post, comment or message with this id. An item without an open flag gives an empty page.',
    ),
}).strict();
export type FlagsQuery = z.infer<typeof FlagsQuery>;
type _FlagsQueryMatches = Matches<DomainFlagsQuery, FlagsQuery>;

const PostTitle = z.string().trim().min(1).max(200);
const PostBody = z
  .string()
  .max(50_000)
  .describe(
    "The post's text, in the installation's body format (plain text unless the installation sets one). Mention a member with `<@orgUserId>`.",
  );
const PostExtra = boundedJsonSchema(16 * 1024);

export const CreatePost = z
  .object({
    spaceId: idSchema.describe(
      'The space of the community to post in. 404 when it is not a space of this community or the caller cannot open it.',
    ),
    title: PostTitle,
    body: PostBody,
    topicId: idSchema
      .nullable()
      .describe("One of the space's topics, or null to put the post under no topic."),
    extra: PostExtra.default({}),
    coverAssetId: idSchema
      .nullable()
      .describe(
        'A ready image the caller uploaded through `requestUpload` with `source: member`, or null for no cover.',
      ),
    mode: z
      .enum(['draft', 'submit', 'schedule'])
      .describe(
        '`draft` keeps the post to yourself. `submit` publishes it, or holds it for review when the space requires review and you do not moderate the community. `schedule` submits it at `scheduledAt`.',
      ),
    scheduledAt: DateTimeInput.nullable().describe(
      'When a scheduled post is submitted. Required, and in the future, when `mode` is `schedule`; ignored otherwise.',
    ),
  })
  .strict();

export const UpdatePost = z
  .object({
    title: PostTitle.optional(),
    body: PostBody.optional(),
    topicId: idSchema
      .nullable()
      .optional()
      .describe("One of the space's topics, or null to put the post under no topic."),
    extra: PostExtra.optional(),
    coverAssetId: idSchema
      .nullable()
      .optional()
      .describe(
        'A ready image the caller uploaded through `requestUpload` with `source: member`, or null to remove the cover.',
      ),
  })
  .strict()
  .describe('The fields to change. A field left out keeps its value.');

export const SchedulePost = z
  .object({
    scheduledAt: DateTimeInput.describe('When the post is submitted; must be in the future'),
  })
  .strict();
export const SetPostReactions = z
  .object({ enabled: z.boolean().describe('Whether readers may react to this post') })
  .strict();
export const FlagReason = z
  .object({
    reason: z.string().trim().min(1).max(1_000).describe('Why the post needs a moderator.'),
  })
  .strict();
export const ResolvePostFlags = z
  .object({
    resolution: postFlagResolutionSchema
      .extract(['dismissed'])
      .describe(
        '`dismissed` closes the open flags and leaves the post up. Removing the post resolves its flags as `removed` instead.',
      ),
  })
  .strict();

export const PostCommentsPage = paginated(CommentView);
