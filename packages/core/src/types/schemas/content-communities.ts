import { z } from 'zod';
import {
  communitySchema,
  communityStatusSchema,
  spaceLinkViewSchema,
  spaceSchema,
  spaceSettingsSchema,
  spaceTopicSchema,
} from './content.js';
import { subscriptionViewSchema } from './discussion.js';
import { spaceMemberStatusSchema } from './entitlements.js';

export const communityListItemSchema = communitySchema
  .extend({
    status: communityStatusSchema.describe(
      '`draft`: only holders of `communities:read` on it see it. `published`: its members see it',
    ),
    thumbnailUrl: z
      .string()
      .nullable()
      .describe(
        'Where the cover image is served. A public URL for a published community, a signed link that expires for a draft. Null when no cover is set',
      ),
    memberCount: z
      .number()
      .int()
      .min(0)
      .describe(
        'The members of the community, as `listCommunityMembers` counts them: the people an active grant opens the published community to, directly or through a bundle, and the people who hold `communities:read` on it',
      ),
    spaceCount: z.number().int().min(0).describe('How many spaces the community has'),
    member: z
      .boolean()
      .describe(
        'Whether the caller is a member: they hold `communities:read` on the community, or it is published and an active grant opens it to them. Only members see a community, so a returned community has it true',
      ),
  })
  .strict();
export type CommunityListItem = z.output<typeof communityListItemSchema>;

export const communityDetailSchema = communityListItemSchema;
export type CommunityDetail = z.output<typeof communityDetailSchema>;

export const communitySortSchema = z.enum([
  'title',
  '-title',
  'slug',
  '-slug',
  'status',
  '-status',
  'createdAt',
  '-createdAt',
  'updatedAt',
  '-updatedAt',
]);
export type CommunitySort = z.infer<typeof communitySortSchema>;

export const communitiesQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    search: z.string().optional(),
    sort: communitySortSchema.optional(),
    status: communityStatusSchema.optional(),
  })
  .strict();
export type CommunitiesQuery = z.infer<typeof communitiesQuerySchema>;

export const spaceListItemSchema = spaceSchema
  .extend({
    description: z.string().nullable().describe('Null when the space is locked for the caller'),
    capacity: z
      .number()
      .int()
      .nullable()
      .describe(
        'The most active members a `by_request` or `by_invite` space takes. Null without a limit, and when the space is locked for the caller',
      ),
    settings: spaceSettingsSchema
      .nullable()
      .describe(
        'The defaults for posts in the space. Null when the space is locked for the caller',
      ),
    coverUrl: z
      .string()
      .nullable()
      .describe(
        'Where the cover is served: a public URL in a published community, a signed link that expires in a draft one. Null when none is set',
      ),
    backgroundUrl: z.string().nullable().describe('The background image, served as `coverUrl` is'),
    iconUrl: z.string().nullable().describe('The icon, served as `coverUrl` is'),
    topics: z
      .array(spaceTopicSchema)
      .describe(
        'The topics a post in the space may carry, in order. Empty when the space is locked',
      ),
    links: z
      .array(spaceLinkViewSchema)
      .describe(
        'The linked courses, downloads, communities and events, in order. A link to an item that is not published (a draft, or a canceled event) is left out unless the caller holds the read permission of its type on it or `communities:read` on this community. Empty when the space is locked',
      ),
    memberCount: z
      .number()
      .int()
      .min(0)
      .describe(
        'For an `all_members` space, the members of the community, as `listCommunityMembers` counts them. For a `by_request` or `by_invite` space, those of them with an active place in it; people who open every space hold no place and are not counted',
      ),
    standing: spaceMemberStatusSchema
      .nullable()
      .describe(
        "The status of the caller's place in the space. `requested`: they asked to join and no one has answered. `invited`: they may accept or refuse. `active`: they are a member of the space. `revoked`: their place was taken away or they left. Null when they hold no place",
      ),
    locked: z
      .boolean()
      .describe(
        'True when the caller cannot open the space: they are not a member of the community, or the space is `by_request` or `by_invite` and they neither hold an active place nor open every space',
      ),
    full: z
      .boolean()
      .describe('True when the space has a capacity and `memberCount` has reached it'),
    subscription: subscriptionViewSchema
      .nullable()
      .describe(
        "The caller's mute on the space while it applies. Null without one, once it has run out, and when the space is locked",
      ),
  })
  .strict();
export type SpaceListItem = z.output<typeof spaceListItemSchema>;
