import type {
  CommentSettings as DomainCommentSettings,
  ListCommentsQuery as DomainListCommentsQuery,
} from '@headless-lms/core/types';
import {
  commentAuthorSchema,
  commentCountsSchema,
  commentFlagResolutionSchema,
  commentModerationItemSchema,
  commentsSortSchema,
  commentStatusSchema,
  commentDetailSchema,
  commentListItemSchema,
  idSchema,
} from '@headless-lms/core/schemas';
import { z } from 'zod';
import {
  DateTimeInput,
  ListQuery,
  queryBoolean,
  queryNumber,
  type Matches,
  paginated,
} from './shared.js';

export const CommentStatus = commentStatusSchema;
export type CommentStatus = z.infer<typeof CommentStatus>;

export const CommentAuthor = commentAuthorSchema;
export type CommentAuthor = z.infer<typeof CommentAuthor>;

/** Any single emoji. Open, so widening the picker needs no schema change. */
export const ReactionEmoji = z.string().min(1).max(16);
export type ReactionEmoji = z.infer<typeof ReactionEmoji>;

/** Counts by emoji; unused ones are absent, so no reactions serves `{}`. */
export const ReactionCounts = z.record(z.string(), z.number().int());
export type ReactionCounts = z.infer<typeof ReactionCounts>;

const Following = z
  .object({ state: z.literal('following') })
  .strict()
  .describe('Follow the post: you are notified of its new comments');
const Muted = z
  .object({
    state: z.literal('muted'),
    mutedUntil: DateTimeInput.nullable()
      .optional()
      .describe('When the mute ends. Omit or null to mute until you change it'),
  })
  .strict()
  .describe('Mute it: its activity stops notifying you, except mentions and actions on you');
const Unsubscribed = z
  .object({ state: z.literal('none') })
  .strict()
  .describe('Neither follow nor mute it');

export const SetPostSubscription = z.discriminatedUnion('state', [Following, Muted, Unsubscribed]);
export const SetMute = z.discriminatedUnion('state', [Muted, Unsubscribed]);

export const CommentListItem = commentListItemSchema;
export type CommentListItem = z.infer<typeof CommentListItem>;

export const CommentDetail = commentDetailSchema;
export type CommentDetail = z.infer<typeof CommentDetail>;

export const CommentModerationItem = commentModerationItemSchema;
export type CommentModerationItem = z.infer<typeof CommentModerationItem>;

/** A course's comment settings. Stored under the course, carried on the course
 *  payload as `settings.comments`. */
export const CommentSettings = z.object({
  enabled: z.boolean(),
  threaded: z.boolean(),
  requireReview: z.boolean(),
  reactions: z.boolean(),
});
export type CommentSettings = z.infer<typeof CommentSettings>;
type _CommentSettingsMatchesDomain = Matches<DomainCommentSettings, CommentSettings> &
  Matches<CommentSettings, DomainCommentSettings>;

/** The course settings with the activity's override applied: `enabled` is the
 *  resolved answer for this activity, not the course switch. */
export const CommentsConfig = z.object({
  enabled: z
    .boolean()
    .describe(
      'Whether discussion is on for this activity: on for the course and not switched off on the activity. When false the activity serves no comments and accepts none.',
    ),
  threaded: z.boolean().describe('Whether a top-level comment accepts replies.'),
  requireReview: z
    .boolean()
    .describe(
      'Whether a new comment waits for a moderator before it is published. A comment by a holder of `courses:moderate` on the course is published at once.',
    ),
  reactions: z.boolean().describe('Whether comments accept and show reactions.'),
});
export type CommentsConfig = z.infer<typeof CommentsConfig>;
type _CommentsConfigMatchesDomain = Matches<DomainCommentSettings, CommentsConfig> &
  Matches<CommentsConfig, DomainCommentSettings>;

export const CommentThreadsQuery = z
  .object({
    page: queryNumber(z.number().int().min(1).default(1)).describe(
      'Which page of top-level comments, from 1.',
    ),
    pageSize: queryNumber(z.number().int().min(1).max(100).default(20)).describe(
      'How many top-level comments a page holds, 100 at most. Their replies come with them and do not count.',
    ),
  })
  .strict();
export type CommentThreadsQuery = z.infer<typeof CommentThreadsQuery>;

export const ActivityCommentsPage = paginated(CommentListItem).extend({
  config: CommentsConfig.describe(
    "The activity's resolved comment settings. Returned with every page, an empty one included.",
  ),
});
export type ActivityCommentsPage = z.infer<typeof ActivityCommentsPage>;

export const CreateComment = z
  .object({
    body: z
      .string()
      .trim()
      .min(1)
      .max(10_000)
      .describe('The text. Mention a person as `<@orgUserId>`.'),
    parentId: idSchema
      .nullable()
      .default(null)
      .describe(
        'The published top-level comment this replies to, on the same activity or post. Null or absent for a top-level comment.',
      ),
  })
  .strict();
export type CreateComment = z.infer<typeof CreateComment>;

export const EditComment = z
  .object({
    body: z
      .string()
      .trim()
      .min(1)
      .max(10_000)
      .describe('The new text, in place of the old. Mention a person as `<@orgUserId>`.'),
  })
  .strict();
export type EditComment = z.infer<typeof EditComment>;

/** Replaces whatever the reader had. Clearing is DELETE, which carries no body. */
export const SetReaction = z
  .object({ emoji: ReactionEmoji.describe('Replaces any reaction you already had') })
  .strict();
export type SetReaction = z.infer<typeof SetReaction>;

export const ResolveCommentFlags = z
  .object({
    resolution: commentFlagResolutionSchema
      .extract(['dismissed'])
      .describe(
        '`dismissed` closes the open flags and leaves the comment up. Removing the comment resolves its flags as `removed` instead.',
      ),
  })
  .strict();
export type ResolveCommentFlags = z.infer<typeof ResolveCommentFlags>;

export const FlagComment = z
  .object({
    reason: z
      .string()
      .max(1_000)
      .default('')
      .describe('Why the comment needs a moderator. Empty when absent.'),
  })
  .strict();
export type FlagComment = z.infer<typeof FlagComment>;

export const CommentsQuery = ListQuery.extend({
  search: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe(
      "Keeps comments whose text, or whose author's first name, last name, full name or display name, contains this, ignoring case.",
    ),
  sort: commentsSortSchema
    .optional()
    .describe(
      'Sort key, with `-` in front for descending; `-createdAt` when absent. `createdAt`: when the comment was written. `updatedAt`: when it last changed. `status`: `pending`, then `published`, then `removed`. `title`: the title of the activity or post the comment is on, ignoring case. Comments that tie are ordered by id.',
    ),
  status: CommentStatus.optional().describe('Keeps comments in this status.'),
  flagged: queryBoolean()
    .optional()
    .describe(
      '`true` keeps comments with at least one open flag, `false` keeps comments with none.',
    ),
  courseId: idSchema.optional().describe('Keeps comments on the activities of this course.'),
  communityId: idSchema.optional().describe('Keeps comments on the posts of this community.'),
  activityId: idSchema.optional().describe('Keeps comments on this activity.'),
  orgUserId: idSchema.optional().describe('Keeps comments written by this person.'),
});
export type CommentsQuery = z.infer<typeof CommentsQuery>;
type _CommentsQueryMatches = Matches<DomainListCommentsQuery, CommentsQuery>;

export const CommentsPage = paginated(CommentModerationItem).extend({
  counts: commentCountsSchema.describe(
    'How many comments are in each status, and how many carry an open flag, among those the other filters and the search keep, whatever `status` and `flagged` are.',
  ),
});
export type CommentsPage = z.infer<typeof CommentsPage>;

export const DiscussionActivityParam = z.object({
  activityId: z.string().describe('The activity id.'),
});
export type DiscussionActivityParam = z.infer<typeof DiscussionActivityParam>;

export const CommentIdParam = z.object({ commentId: z.string().describe('The comment id.') });
export type CommentIdParam = z.infer<typeof CommentIdParam>;
