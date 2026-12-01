import { z } from 'zod';
import {
  communityDetailSchema,
  communityListItemSchema,
  communitySortSchema,
  communityStatusSchema,
  createCommunityInputSchema,
  createSpaceInputSchema,
  idSchema,
  setSpaceTopicsInputSchema,
  spaceListItemSchema,
  spaceMemberSchema,
  updateCommunityInputSchema,
  updateSpaceInputSchema,
} from '@headless-lms/core/schemas';
import type {
  CommunityAnalytics as DomainCommunityAnalytics,
  CommunityMember as DomainCommunityMember,
} from '@headless-lms/core/reporting/admin';
import type { DirectoryEntry as DomainDirectoryEntry } from '@headless-lms/core/reporting/member';
import type { CommunitiesQuery as DomainCommunitiesQuery } from '@headless-lms/core/types';
import { ListQuery, OrgUserProfileSchema, PageQuery, paginated, type Matches } from './shared.js';

export const CommunityListItem = communityListItemSchema;
export const CommunityDetail = communityDetailSchema;
export const CommunitiesQuery = ListQuery.extend({
  search: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe('Keeps communities whose title or description contains this text, ignoring case.'),
  sort: communitySortSchema
    .optional()
    .describe(
      'Sort key, with `-` in front for descending; `-createdAt` when absent. `title`, `slug` and `status` sort by that text, `createdAt` and `updatedAt` by that time.',
    ),
  status: communityStatusSchema
    .optional()
    .describe(
      'Keeps communities with this status. A draft is only ever returned to a caller who holds `communities:read` or `communities:moderate` on it.',
    ),
});
type _CommunitiesQueryMatches = Matches<DomainCommunitiesQuery, z.infer<typeof CommunitiesQuery>>;
export const CommunitiesPage = paginated(CommunityListItem);
export const CreateCommunity = createCommunityInputSchema;
export const UpdateCommunity = updateCommunityInputSchema;
export const SpaceListItem = spaceListItemSchema;
export const SpaceMember = spaceMemberSchema;
export const SpaceMembersPage = paginated(SpaceMember);
export const CreateSpace = createSpaceInputSchema;
export const UpdateSpace = updateSpaceInputSchema;
export const SetSpaceTopics = setSpaceTopicsInputSchema;
export const OrderedIds = z
  .object({
    ids: z
      .array(idSchema)
      .min(1)
      .max(200)
      .describe('Every id in the collection, once each, in the new order'),
  })
  .strict();
export const SpaceLinkBody = z
  .object({ contentId: idSchema.describe('The course, download or community to link') })
  .strict();

export const CommunityIdParam = z.object({ communityId: z.string() });
export const CommunitySpaceParam = z.object({ communityId: z.string(), spaceId: z.string() });
export const SpaceIdParam = z.object({ spaceId: z.string() });
export const SpaceLinkParam = CommunitySpaceParam.extend({ linkId: z.string() });
export const SpaceMemberParam = CommunitySpaceParam.extend({ orgUserId: z.string() });
export const CommunityPostParam = z.object({ communityId: z.string(), postId: z.string() });
export const CommunityCommentParam = z.object({ communityId: z.string(), commentId: z.string() });
export const CommunityMessageParam = z.object({ communityId: z.string(), messageId: z.string() });
export const CommunityChatParam = z.object({ communityId: z.string(), chatId: z.string() });

export const CommunityMember = OrgUserProfileSchema.extend({
  team: z.boolean().describe('Shown as team in the community.'),
  roleName: z
    .string()
    .nullable()
    .describe('The name of the role that makes them team in the community, or null.'),
  opensEverySpace: z
    .boolean()
    .describe('Opens every space of the community, so holds no place in its spaces.'),
});
type _CommunityMemberMatches = Matches<DomainCommunityMember, z.infer<typeof CommunityMember>> &
  Matches<z.infer<typeof CommunityMember>, DomainCommunityMember>;
export const CommunityMembersQuery = PageQuery.extend({
  search: z.string().trim().optional(),
  notInSpace: z
    .string()
    .optional()
    .describe(
      'Only members who can still be placed in this space: no open place in it, and not opening every space.',
    ),
});
export const CommunityMembersPage = paginated(CommunityMember);

const SpacePlacementStatus = z.enum(['requested', 'invited', 'active', 'revoked']);
export const SpaceRosterQuery = PageQuery.extend({
  search: z.string().trim().optional(),
  status: SpacePlacementStatus.optional().describe('Only placements with this status.'),
});
export const SpaceRosterEntry = OrgUserProfileSchema.extend({
  placementId: z.string().describe("The id of the person's place in the space."),
  status: SpacePlacementStatus,
  source: z.enum(['request', 'invite', 'manual']),
  createdAt: z.string(),
  updatedAt: z
    .string()
    .describe('When the place last changed, such as when a request was approved.'),
});
export const SpaceRosterPage = paginated(SpaceRosterEntry).extend({
  counts: z
    .object({
      requested: z.number().int(),
      invited: z.number().int(),
      active: z.number().int(),
      revoked: z.number().int(),
    })
    .describe('Places per status among those the search matches, whatever `status` is.'),
});

export const DirectoryEntry = z.object({
  orgUserId: z.string(),
  displayName: z.string().nullable(),
  headline: z.string().nullable(),
  bio: z.string().nullable(),
  imageAssetId: z.string().nullable(),
  imageUrl: z.string().nullable(),
  team: z.boolean().describe('Shown as team in this community'),
  roleName: z
    .string()
    .nullable()
    .describe('The name of the role that makes the person team here; null when not team'),
  opensEverySpace: z
    .boolean()
    .describe('Opens every space in this community, so holds no place in its spaces'),
});
type _DirectoryMatches = Matches<
  Omit<DomainDirectoryEntry, 'userId'>,
  z.infer<typeof DirectoryEntry>
> &
  Matches<z.infer<typeof DirectoryEntry>, Omit<DomainDirectoryEntry, 'userId'>>;
export const DirectoryQuery = PageQuery.extend({
  search: z.string().trim().max(100).optional().describe('Matches part of a display name'),
});
export const DirectoryPage = paginated(DirectoryEntry);

export const CommunityAnalytics = z.object({
  memberCount: z.number().int(),
  activeMembers: z.number().int(),
  postsPerSpace: z.array(z.object({ spaceId: z.string(), count: z.number().int() })),
  commentsPerPost: z.array(z.object({ postId: z.string(), count: z.number().int() })),
  messagesSent: z.number().int(),
  flagsRaised: z.number().int(),
  flagsResolved: z.number().int(),
  grantsLapsed: z.number().int(),
  grantsRenewed: z.number().int(),
});
type _AnalyticsMatches = Matches<DomainCommunityAnalytics, z.infer<typeof CommunityAnalytics>> &
  Matches<z.infer<typeof CommunityAnalytics>, DomainCommunityAnalytics>;
