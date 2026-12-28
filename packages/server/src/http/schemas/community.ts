import { z } from 'zod';
import {
  communityAnalyticsSchema,
  communityDetailSchema,
  communityListItemSchema,
  communityMemberContactSchema,
  communityMemberDetailSchema,
  communityMemberListItemSchema,
  communityMemberSortSchema,
  communitySortSchema,
  communityStatusSchema,
  createCommunityInputSchema,
  createSpaceInputSchema,
  idSchema,
  setSpaceTopicsInputSchema,
  spaceDetailSchema,
  spaceListItemSchema,
  spaceMemberContactsPageSchema,
  spaceMemberDetailSchema,
  spaceMemberSortSchema,
  spaceMemberStatusSchema,
  spaceMembersPageSchema,
  updateCommunityInputSchema,
  updateSpaceInputSchema,
} from '@headless-lms/core/schemas';
import type {
  CommunitiesQuery as DomainCommunitiesQuery,
  CommunityMembersQuery as DomainCommunityMembersQuery,
  SpaceMembersQuery as DomainSpaceMembersQuery,
} from '@headless-lms/core/types';
import { ListQuery, PageQuery, manyOf, paginated, queryBoolean, type Matches } from './shared.js';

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
  status: manyOf(communityStatusSchema)
    .optional()
    .describe(
      'Keeps communities with one of these statuses. Repeat the parameter or separate the values with commas. A draft is only ever returned to a caller who holds `communities:read` on it.',
    ),
  permitted: queryBoolean()
    .optional()
    .describe(
      '`true` keeps the communities the caller holds `communities:read` on. `false` keeps the ones the caller is a member of only through a grant.',
    ),
});
type _CommunitiesQueryMatches = Matches<DomainCommunitiesQuery, z.infer<typeof CommunitiesQuery>>;
export const CommunitiesPage = paginated(CommunityListItem);
export const CreateCommunity = createCommunityInputSchema.strict();
export const UpdateCommunity = updateCommunityInputSchema.strict();
export const SpaceListItem = spaceListItemSchema;
export const SpaceDetail = spaceDetailSchema;
export const CreateSpace = createSpaceInputSchema.strict();
export const UpdateSpace = updateSpaceInputSchema.strict();
export const SetSpaceTopics = setSpaceTopicsInputSchema.strict();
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

export const CommunityIdParam = z.object({
  communityId: z.string().describe('The community id.'),
});
export const SpaceIdParam = z.object({ spaceId: z.string().describe('The space id.') });
export const SpaceLinkParam = SpaceIdParam.extend({
  linkId: z.string().describe('The link id.'),
});
export const CommunityMemberParam = CommunityIdParam.extend({
  orgUserId: z.string().describe('The org user id of the member.'),
});
export const SpaceMemberParam = SpaceIdParam.extend({
  orgUserId: z.string().describe('The org user id of the member.'),
});

export const CommunityMember = communityMemberListItemSchema;
export const CommunityMembersQuery = PageQuery.extend({
  search: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe(
      'Keeps people whose first name, last name, full name or display name contains this text, ignoring case. `listCommunityMemberContacts` also matches the email.',
    ),
  sort: communityMemberSortSchema
    .optional()
    .describe(
      'Sort key, with `-` in front for descending; `name` when absent. `name`: the display name. `firstName`: first name, then last name. `lastName`: last name, then first name. People without the value come last in both directions.',
    ),
  team: queryBoolean()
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
export const CommunityMemberDetail = communityMemberDetailSchema;
export const CommunityMemberContactsPage = paginated(communityMemberContactSchema);

export const SpaceMember = spaceMemberDetailSchema;
export const SpaceMembersQuery = PageQuery.extend({
  search: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe(
      'Keeps placements whose person has a first name, last name, full name or display name that contains this text, ignoring case. `listSpaceMemberContacts` also matches the email.',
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
export const SpaceMemberContactsPage = spaceMemberContactsPageSchema;

export const CommunityAnalytics = communityAnalyticsSchema;
export type CommunityAnalytics = z.infer<typeof CommunityAnalytics>;
