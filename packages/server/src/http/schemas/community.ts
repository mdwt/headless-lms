import { z } from 'zod';
import {
  communityMemberListItemSchema,
  communityMemberSortSchema,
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
  spaceMemberDetailSchema,
  spaceMemberSortSchema,
  spaceMemberStatusSchema,
  spaceMembersPageSchema,
  spaceViewSchema,
  subscriptionViewSchema,
  updateCommunityInputSchema,
  updateSpaceInputSchema,
} from '@headless-lms/core/schemas';
import type {
  CommunityMembersQuery as DomainCommunityMembersQuery,
  SpaceMembersQuery as DomainSpaceMembersQuery,
} from '@headless-lms/core/types';
import type { CommunityAnalytics as DomainCommunityAnalytics } from '@headless-lms/core/reporting/admin';
import type {
  CommunityHome as DomainCommunityHome,
  CommunityHomeSpace as DomainCommunityHomeSpace,
} from '@headless-lms/core/reporting/member';
import { ListQuery, PageQuery, manyOf, paginated, type Matches } from './shared.js';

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

export const CommunityMember = communityMemberListItemSchema;
export const CommunityMembersQuery = PageQuery.extend({
  search: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe(
      'Keeps people whose first name, last name, full name or display name contains this text, ignoring case. For a caller who holds `people:read`, the email is searched too. An invited person matches on the email only.',
    ),
  sort: communityMemberSortSchema
    .optional()
    .describe(
      'Sort key, with `-` in front for descending; `name` when absent. `name`: the display name. `firstName`: first name, then last name. `lastName`: last name, then first name. People without the value come last in both directions.',
    ),
  team: z
    .stringbool()
    .optional()
    .describe(
      '`true` keeps the people shown as team in the community. `false` keeps everyone else.',
    ),
  notInSpace: idSchema
    .optional()
    .describe(
      'The id of a space. Keeps the people who can still be placed in it: they do not open every space, and they have no request, invitation or membership in it. A removed placement does not count.',
    ),
  excluding: manyOf(idSchema, 50)
    .optional()
    .describe(
      'Org user ids to leave out. Repeat the parameter or separate the values with commas.',
    ),
});
type _CommunityMembersQueryMatches = Matches<
  DomainCommunityMembersQuery,
  z.infer<typeof CommunityMembersQuery>
>;
export const CommunityMembersPage = paginated(CommunityMember);

export const SpaceMember = spaceMemberDetailSchema;
export const SpaceMembersQuery = PageQuery.extend({
  search: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe(
      'Keeps placements whose person has a first name, last name, full name or display name that contains this text, ignoring case. For a caller who holds `people:read`, the email is searched too.',
    ),
  sort: spaceMemberSortSchema
    .optional()
    .describe(
      'Sort key, with `-` in front for descending; `createdAt` when absent. `createdAt`: when the placement was made. `updatedAt`: when it last changed. `name`: the display name of the person, people without one last.',
    ),
  status: spaceMemberStatusSchema
    .optional()
    .describe(
      'Keeps placements with this status: `requested`, `invited`, `active` or `revoked`. A caller without `communities:moderate` on the community sees `active` placements only.',
    ),
});
type _SpaceMembersQueryMatches = Matches<
  DomainSpaceMembersQuery,
  z.infer<typeof SpaceMembersQuery>
>;
export const SpaceMembersPage = spaceMembersPageSchema;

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
