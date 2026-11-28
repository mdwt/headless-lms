import { z } from 'zod';
import {
  communityStatusSchema,
  communityViewSchema,
  createCommunityInputSchema,
  createSpaceInputSchema,
  dmSettingsSchema,
  idSchema,
  patchDmSettingsInputSchema,
  permissionSchema,
  patchCommunitySettingsInputSchema,
  setSpaceTopicsInputSchema,
  spaceViewSchema,
  spaceMemberSchema,
  subscriptionViewSchema,
  updateCommunityInputSchema,
  updateSpaceInputSchema,
} from '@headless-lms/core/schemas';
import type {
  CommunityAnalytics as DomainCommunityAnalytics,
  CommunityMember as DomainCommunityMember,
} from '@headless-lms/core/reporting/admin';
import type {
  CommunityHome as DomainCommunityHome,
  CommunityHomeSpace as DomainCommunityHomeSpace,
  DirectoryEntry as DomainDirectoryEntry,
} from '@headless-lms/core/reporting/member';
import { ListQuery, OrgUserProfileSchema, PageQuery, paginated, type Matches } from './shared.js';

export const Community = communityViewSchema;
export const CommunitiesQuery = ListQuery.extend({
  status: communityStatusSchema.optional(),
});
export const CommunitiesPage = paginated(Community);
export const CreateCommunity = createCommunityInputSchema;
export const UpdateCommunity = updateCommunityInputSchema;
export const PatchDmSettings = patchDmSettingsInputSchema;
export const PatchCommunitySettings = patchCommunitySettingsInputSchema;
export const DmSettings = dmSettingsSchema;
export const SpaceDetail = spaceViewSchema;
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
  email: z
    .string()
    .nullable()
    .describe("An invited person's email is the one on the organization's own invite."),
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
  email: z
    .string()
    .nullable()
    .describe("An invited person's email is the one on the organization's own invite."),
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

const CommunityHomeSpaceBase = z.object({
  id: z.string(),
  name: z.string(),
  memberCount: z.number().int().describe('Active space members'),
  accessRule: z.enum(['all_members', 'by_request', 'by_invite']),
  standing: z
    .enum(['open', 'member', 'requested', 'invited', 'full', 'none'])
    .describe(
      'Where the viewer stands with this space, and so which action it offers. `open`: the viewer can open it without joining (an all-members space, or the viewer opens every space). `member`: the viewer belongs to it. `requested`: the viewer asked to join and awaits a decision. `invited`: the viewer may accept or refuse an invitation. `full`: it is at capacity. `none`: none of these; ask to join a `by_request` space, or wait for an invitation to a `by_invite` one.',
    ),
  coverUrl: z.string().nullable(),
  backgroundUrl: z.string().nullable(),
  iconUrl: z.string().nullable(),
});

export const LockedCommunitySpace = CommunityHomeSpaceBase.extend({
  locked: z
    .literal(true)
    .describe(
      'The viewer cannot open this space. Only enough to request a place, accept an invite or contact the team is served; never its description, topics, links or settings',
    ),
});

export const OpenCommunitySpace = CommunityHomeSpaceBase.extend({
  locked: z.literal(false).describe('The viewer can open this space and read its feed'),
  description: z.string().nullable(),
  capacity: z.number().int().nullable(),
  settings: z.object({
    comments: z.boolean(),
    reactions: z.boolean(),
    requireReview: z.boolean(),
  }),
  topics: z.array(z.object({ id: z.string(), name: z.string() })),
  links: z
    .array(
      z.object({
        id: z.string(),
        contentId: z.string(),
        type: z.enum(['course', 'download', 'community']),
        title: z.string(),
      }),
    )
    .describe(
      "Linked content that is published; a holder of the item's read permission also sees it unpublished",
    ),
  subscription: subscriptionViewSchema
    .nullable()
    .describe('Your mute on this space while it applies; null when none'),
});

export const CommunityHomeSpace = z
  .discriminatedUnion('locked', [LockedCommunitySpace, OpenCommunitySpace])
  .describe(
    'A space as the viewer sees it. A by-invite space the viewer is not invited to or a member of is never served',
  );
type _HomeSpaceMatches = Matches<DomainCommunityHomeSpace, z.infer<typeof CommunityHomeSpace>> &
  Matches<z.infer<typeof CommunityHomeSpace>, DomainCommunityHomeSpace>;

export const CommunityHome = z.object({
  communityId: z.string(),
  title: z.string(),
  description: z.string(),
  thumbnailUrl: z.string().nullable(),
  dm: dmSettingsSchema,
  spaces: z.array(CommunityHomeSpace),
  viewer: z
    .object({
      permissions: z.array(permissionSchema).describe('What the viewer holds on this community'),
      opensEverySpace: z
        .boolean()
        .describe('The viewer opens every space, so holds no place in its spaces'),
      team: z.boolean().describe('The viewer is shown as team here'),
      roleName: z.string().describe("The name of the viewer's role here"),
      canCreateEvents: z.boolean().describe('The viewer holds `events:write` on the org'),
    })
    .describe('The viewer in this community'),
});
type _HomeMatches = Matches<DomainCommunityHome, z.infer<typeof CommunityHome>> &
  Matches<z.infer<typeof CommunityHome>, DomainCommunityHome>;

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
