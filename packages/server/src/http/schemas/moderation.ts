import { z } from 'zod';
import {
  commentAuthorSchema,
  commentStatusSchema,
  idSchema,
  moderationItemKindSchema,
  moderationSortSchema,
  personSchema,
} from '@headless-lms/core/schemas';
import { Chat, MessageView } from './chats.js';
import { PostView } from './posts.js';
import { ListQuery, paginated } from './shared.js';

export const ModerationItemsQuery = ListQuery.extend({
  sort: moderationSortSchema
    .optional()
    .describe('Default `createdAt`, oldest first: when the item came into the queue.'),
  spaceId: idSchema
    .optional()
    .describe('Only the posts and comments of this space. Messages belong to no space.'),
  kind: moderationItemKindSchema.optional().describe('Only items of this kind.'),
});

const ModerationComment = z.object({
  id: z.string(),
  postId: z.string(),
  body: z.string(),
  status: commentStatusSchema,
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

const SpaceName = z.string().describe('The name of the space the post or comment is in.');

function moderationItem<P extends z.ZodTypeAny>(person: P) {
  const base = {
    createdAt: z.coerce
      .date()
      .describe(
        'When the item came into the queue: when a pending post was made, or when its oldest open flag was raised.',
      ),
    person: person.describe('Who wrote the post, comment or message.'),
    flags: z
      .array(
        z.object({
          id: z.string(),
          reason: z.string(),
          createdAt: z.coerce.date(),
          person: person.describe('Who raised the flag.'),
        }),
      )
      .describe('The open flags, oldest first. Empty for a pending post.'),
  };
  return z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('pending_post'),
      spaceId: z.string(),
      spaceName: SpaceName,
      post: PostView,
      ...base,
    }),
    z.object({
      kind: z.literal('flagged_post'),
      spaceId: z.string(),
      spaceName: SpaceName,
      post: PostView,
      ...base,
    }),
    z.object({
      kind: z.literal('flagged_comment'),
      spaceId: z.string(),
      spaceName: SpaceName,
      comment: ModerationComment,
      ...base,
    }),
    z.object({
      kind: z.literal('flagged_message'),
      spaceId: z.null(),
      spaceName: z.null(),
      message: MessageView,
      chat: Chat.extend({
        memberCount: z.number().int().describe('People in the chat who have not left it.'),
      }),
      ...base,
    }),
  ]);
}

export const ModerationItem = moderationItem(personSchema);
export const ModerationItemsPage = paginated(ModerationItem);
export const MemberModerationItem = moderationItem(commentAuthorSchema);
export const MemberModerationItemsPage = paginated(MemberModerationItem);

export const CommunitySummary = z.object({
  spaces: z
    .number()
    .int()
    .nullable()
    .describe(
      'Spaces in the community. Null unless you hold `communities:read` or `communities:moderate` on it.',
    ),
  members: z
    .number()
    .int()
    .nullable()
    .describe(
      'People with active access to the community, directly or through a bundle. Null without `access:read`.',
    ),
  moderation: z
    .object({
      spaces: z
        .array(
          z.object({
            spaceId: z.string(),
            pendingPosts: z.number().int(),
            flaggedPosts: z.number().int(),
            flaggedComments: z.number().int(),
          }),
        )
        .describe(
          'For each space you can open: posts awaiting review, and posts and comments with open flags.',
        ),
      flaggedMessages: z.number().int().describe('Messages with open flags in the community.'),
    })
    .nullable()
    .describe(
      'Null unless you hold `communities:moderate` on the community and are a member of it.',
    ),
});

export const ModerationSummary = z.object({
  communities: z
    .array(
      CommunitySummary.extend({
        communityId: z.string(),
        title: z.string(),
      }),
    )
    .describe('Each community you moderate and are a member of, by title.'),
});
