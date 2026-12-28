import { z } from 'zod';
import { contentTypeSchema, eventAttendeeSourceSchema } from './content.js';
import { idSchema } from './shared.js';

export const entitlementStatusSchema = z.enum(['active', 'revoked']);
export type EntitlementStatus = z.infer<typeof entitlementStatusSchema>;

export const grantStatusSchema = z
  .enum(['active', 'expired', 'revoked'])
  .describe(
    'The status of a grant as it reads now. `revoked`: the grant was revoked. `expired`: it was not revoked and `expiresAt` has passed. `active`: neither.',
  );
export type GrantStatus = z.infer<typeof grantStatusSchema>;

export const entitlementSchema = z
  .object({
    orgId: idSchema,
    id: idSchema.describe('The id of the grant.'),
    orgUserId: idSchema.describe('The person the grant is made to.'),
    bundleId: idSchema.nullable().describe('The bundle the grant is to; null for a content item.'),
    contentId: idSchema
      .nullable()
      .describe('The content item the grant is to; null for a grant to a bundle.'),
    status: entitlementStatusSchema.describe(
      'The stored status: `active` or `revoked`. A grant past `expiresAt` is still stored as `active`; the grant list returns it as `expired`.',
    ),
    source: z
      .string()
      .describe(
        'How the grant was made: `manual` by staff or an API client, `self` by the person registering for an event, `automation` by a workflow, or the id an integration gave.',
      ),
    grantedAt: z.coerce.date().describe('When the grant was made, or last made active again.'),
    expiresAt: z.coerce.date().nullable().describe('When access ends; null never expires.'),
    revokedAt: z.coerce.date().nullable().describe('When it was revoked; null unless revoked.'),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type Entitlement = z.output<typeof entitlementSchema>;
export type EntitlementInput = z.input<typeof entitlementSchema>;

const holderFields = {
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
  email: z
    .string()
    .nullable()
    .describe(
      "The person's email. For an invited person, the email on the organization's own invite, or null when that invite is gone.",
    ),
  image: z
    .string()
    .nullable()
    .describe(
      'The public URL of the profile photo the person set in this organization. Null for an invited person and when no photo is set.',
    ),
};

export const entitlementTargetTypeSchema = z.enum([...contentTypeSchema.options, 'bundle']);
export type EntitlementTargetType = z.infer<typeof entitlementTargetTypeSchema>;

export const entitlementTargetSchema = z
  .object({
    type: entitlementTargetTypeSchema.describe(
      'What the grant is to: a content item of this type, or `bundle`.',
    ),
    id: idSchema.describe('The id of that content item or bundle.'),
    title: z.string().describe('The title of the content item, or the name of the bundle.'),
  })
  .strict();
export type EntitlementTarget = z.output<typeof entitlementTargetSchema>;

export const entitlementListItemSchema = z
  .object({
    orgId: idSchema,
    id: idSchema.describe('The id of the grant.'),
    orgUserId: idSchema.describe('The person the grant is made to.'),
    bundleId: idSchema.nullable().describe('The bundle the grant is to; null for a content item.'),
    contentId: idSchema
      .nullable()
      .describe('The content item the grant is to; null for a grant to a bundle.'),
    status: grantStatusSchema,
    source: z
      .string()
      .describe(
        'How the grant was made: `manual` by staff or an API client, `self` by the person registering for an event, `automation` by a workflow, or the id an integration gave.',
      ),
    grantedAt: z.coerce.date().describe('When the grant was made, or last made active again.'),
    expiresAt: z.coerce.date().nullable().describe('When access ends; null never expires.'),
    revokedAt: z.coerce.date().nullable().describe('When it was revoked; null unless revoked.'),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
    ...holderFields,
    target: entitlementTargetSchema.describe('What the grant opens.'),
  })
  .strict();
export type EntitlementListItem = z.output<typeof entitlementListItemSchema>;

export const entitlementDetailSchema = entitlementListItemSchema;
export type EntitlementDetail = z.output<typeof entitlementDetailSchema>;

export const entitlementSortSchema = z.enum([
  'grantedAt',
  '-grantedAt',
  'expiresAt',
  '-expiresAt',
  'status',
  '-status',
  'source',
  '-source',
  'firstName',
  '-firstName',
  'lastName',
  '-lastName',
  'email',
  '-email',
  'contentTitle',
  '-contentTitle',
]);
export type EntitlementSort = z.infer<typeof entitlementSortSchema>;

export const entitlementsQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    search: z.string().optional(),
    sort: entitlementSortSchema.optional(),
    status: z.array(grantStatusSchema).optional(),
    source: z.array(z.string()).optional(),
    orgUserId: idSchema.optional(),
    contentId: idSchema.optional(),
    bundleId: idSchema.optional(),
    type: contentTypeSchema.optional(),
    expiresBefore: z.coerce.date().optional(),
  })
  .strict();
export type EntitlementsQuery = z.infer<typeof entitlementsQuerySchema>;

export const courseLearnerSchema = z
  .object({
    id: idSchema.describe('The org user id of the learner.'),
    ...holderFields,
    contentId: idSchema
      .nullable()
      .describe('The content item that grant is to; null when it is to a bundle.'),
    bundleId: idSchema
      .nullable()
      .describe('The bundle that grant is to; null when it is to the course itself.'),
    status: grantStatusSchema.describe(
      'The status of the grant that opens the course to them. Of several grants, the active one is shown before an expired one, and an expired one before a revoked one.',
    ),
    source: z.string().describe('How that grant was made, such as `manual` or `automation`.'),
    grantedAt: z.coerce.date().describe('When that grant was made, or last made active again.'),
    expiresAt: z.coerce.date().nullable().describe('When that grant ends; null never expires.'),
    revokedAt: z.coerce
      .date()
      .nullable()
      .describe('When that grant was revoked; null unless revoked.'),
    totalActivities: z.number().int().min(0).describe('Published activities in the course.'),
    completedActivities: z
      .number()
      .int()
      .min(0)
      .describe('Published activities of the course the learner completed.'),
    progress: z
      .number()
      .int()
      .min(0)
      .max(100)
      .describe(
        '0 to 100: completed published activities over the total, rounded. 0 for a course with none.',
      ),
    lastActivityAt: z.coerce
      .date()
      .nullable()
      .describe('When their progress in the course last changed. Null when they have none.'),
    completedAt: z.coerce
      .date()
      .nullable()
      .describe('When they completed the course. Null until then.'),
  })
  .strict();
export type CourseLearner = z.infer<typeof courseLearnerSchema>;

export const courseLearnerSortSchema = z.enum([
  'name',
  '-name',
  'grantedAt',
  '-grantedAt',
  'lastActivityAt',
  '-lastActivityAt',
  'progress',
  '-progress',
]);
export type CourseLearnerSort = z.infer<typeof courseLearnerSortSchema>;

export const courseLearnersQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    search: z.string().optional(),
    status: grantStatusSchema.optional(),
    sort: courseLearnerSortSchema.optional(),
  })
  .strict();
export type CourseLearnersQuery = z.infer<typeof courseLearnersQuerySchema>;

export const courseLearnerCountsSchema = z
  .object({
    active: z.number().int(),
    expired: z.number().int(),
    revoked: z.number().int(),
  })
  .strict();
export type CourseLearnerCounts = z.infer<typeof courseLearnerCountsSchema>;

export const courseLearnersPageSchema = z
  .object({
    rows: z.array(courseLearnerSchema),
    total: z.number().int(),
    page: z.number().int(),
    pageSize: z.number().int(),
    counts: courseLearnerCountsSchema.describe(
      'Learners per grant status among those the search matches, whatever `status` is.',
    ),
  })
  .strict();
export type CourseLearnersPage = z.infer<typeof courseLearnersPageSchema>;

export const eventAttendeesQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
  })
  .strict();
export type EventAttendeesQuery = z.infer<typeof eventAttendeesQuerySchema>;

export const enrollmentPointSchema = z
  .object({
    date: z.string().describe('A calendar day in UTC, as `YYYY-MM-DD`.'),
    count: z
      .number()
      .int()
      .describe(
        'The grants made on that day, by the date each was made or last made active again.',
      ),
  })
  .strict();
export type EnrollmentPoint = z.infer<typeof enrollmentPointSchema>;

export const enrollmentSeriesQuerySchema = z
  .object({
    days: z.number().int().min(1).max(365),
    contentId: idSchema.optional(),
  })
  .strict();
export type EnrollmentSeriesQuery = z.infer<typeof enrollmentSeriesQuerySchema>;

/** A grant targets exactly one of: a bundle or a single content item. */
export const grantEntitlementInputSchema = z
  .object({
    orgUserId: idSchema,
    contentId: idSchema.nullish(),
    bundleId: idSchema.nullish(),
    expiresAt: z.coerce.date().nullable(),
  })
  .strict()
  .refine((v) => (v.contentId != null) !== (v.bundleId != null), {
    message: 'Provide exactly one of contentId or bundleId',
  });
export type GrantEntitlementInput = z.output<typeof grantEntitlementInputSchema>;

export const grantSourceSchema = eventAttendeeSourceSchema.exclude(['bundle']);
export type GrantSource = z.infer<typeof grantSourceSchema>;

export const spaceMemberStatusSchema = z.enum(['requested', 'invited', 'active', 'revoked']);
export type SpaceMemberStatus = z.infer<typeof spaceMemberStatusSchema>;

export const spaceMemberSourceSchema = z.enum(['request', 'invite', 'manual']);
export type SpaceMemberSource = z.infer<typeof spaceMemberSourceSchema>;

export const spaceMemberSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    communityId: idSchema,
    spaceId: idSchema,
    orgUserId: idSchema,
    status: spaceMemberStatusSchema,
    source: spaceMemberSourceSchema,
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type SpaceMember = z.output<typeof spaceMemberSchema>;

const communityPersonFields = {
  orgUserId: idSchema.describe('The org user id: the person in this organization.'),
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
      "The display name the person set, otherwise their first and last name. For an invited person, the first and last name on the organization's own invite. Null when none of these is set.",
    ),
  headline: z
    .string()
    .nullable()
    .describe('The headline on their profile. Null for an invited person and when not set.'),
  bio: z
    .string()
    .nullable()
    .describe('The bio on their profile. Null for an invited person and when not set.'),
  image: z
    .string()
    .nullable()
    .describe(
      'The public URL of the profile photo the person set in this organization. Null for an invited person and when no photo is set.',
    ),
  team: z
    .boolean()
    .describe(
      'Whether the person is shown as team in the community: their role on the community, or else their org role, is a team role.',
    ),
  roleName: z
    .string()
    .nullable()
    .describe('The name of the role that makes them team in the community. Null when not team.'),
};

export const communityMemberListItemSchema = z
  .object({
    ...communityPersonFields,
    opensEverySpace: z
      .boolean()
      .describe(
        'Whether the person opens every space of the community, and so holds no place in its spaces: they hold `communities:read` on it, or hold `communities:moderate` on it and an active grant opens it to them.',
      ),
  })
  .strict();
export type CommunityMemberListItem = z.infer<typeof communityMemberListItemSchema>;

export const communityMemberDetailSchema = communityMemberListItemSchema;
export type CommunityMemberDetail = z.infer<typeof communityMemberDetailSchema>;

const contactFields = {
  email: z
    .string()
    .nullable()
    .describe(
      "The person's email. For an invited person, the email on the organization's own invite, or null when that invite is gone.",
    ),
};

export const communityMemberContactSchema = communityMemberListItemSchema
  .extend(contactFields)
  .strict();
export type CommunityMemberContact = z.infer<typeof communityMemberContactSchema>;

export const communityMemberSortSchema = z.enum([
  'name',
  '-name',
  'firstName',
  '-firstName',
  'lastName',
  '-lastName',
]);
export type CommunityMemberSort = z.infer<typeof communityMemberSortSchema>;

export const communityMembersQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    search: z.string().optional(),
    sort: communityMemberSortSchema.optional(),
    team: z.boolean().optional(),
    notInSpace: idSchema.optional(),
    excluding: z.array(idSchema).optional(),
  })
  .strict();
export type CommunityMembersQuery = z.infer<typeof communityMembersQuerySchema>;

export const spaceMemberListItemSchema = z
  .object({
    id: idSchema.describe("The id of the placement: the person's place in the space."),
    ...communityPersonFields,
    status: spaceMemberStatusSchema.describe(
      '`requested`: the person asked to join and awaits a decision. `invited`: they were invited and have not answered. `active`: they are a member of the space. `revoked`: the placement was removed, declined, refused or left.',
    ),
    source: spaceMemberSourceSchema.describe(
      'How the placement was made: `request` by the person asking to join, `invite` by an invitation, `manual` by a moderator placing them.',
    ),
    createdAt: z.coerce.date().describe('When the placement was made.'),
    updatedAt: z.coerce
      .date()
      .describe(
        'When the placement last changed, such as when a request was approved or a member was removed.',
      ),
  })
  .strict();
export type SpaceMemberListItem = z.infer<typeof spaceMemberListItemSchema>;

export const spaceMemberContactSchema = spaceMemberListItemSchema.extend(contactFields).strict();
export type SpaceMemberContact = z.infer<typeof spaceMemberContactSchema>;

export const spaceMemberDetailSchema = spaceMemberListItemSchema;
export type SpaceMemberDetail = z.infer<typeof spaceMemberDetailSchema>;

export const spaceMemberSortSchema = z.enum([
  'createdAt',
  '-createdAt',
  'updatedAt',
  '-updatedAt',
  'name',
  '-name',
]);
export type SpaceMemberSort = z.infer<typeof spaceMemberSortSchema>;

export const spaceMembersQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    search: z.string().optional(),
    sort: spaceMemberSortSchema.optional(),
    status: spaceMemberStatusSchema.optional(),
  })
  .strict();
export type SpaceMembersQuery = z.infer<typeof spaceMembersQuerySchema>;

export const spaceMemberCountsSchema = z
  .object({
    requested: z.number().int(),
    invited: z.number().int(),
    active: z.number().int(),
    revoked: z.number().int(),
  })
  .strict();
export type SpaceMemberCounts = z.infer<typeof spaceMemberCountsSchema>;

export const spaceMembersPageSchema = z
  .object({
    rows: z.array(spaceMemberListItemSchema),
    total: z.number().int(),
    page: z.number().int(),
    pageSize: z.number().int(),
    counts: spaceMemberCountsSchema.describe(
      'Placements per status among those the caller may see and the search matches, whatever `status` is. A caller without `communities:moderate` on the community sees active placements only, so the other three are 0.',
    ),
  })
  .strict();
export type SpaceMembersPage = z.infer<typeof spaceMembersPageSchema>;

export const spaceMemberContactsPageSchema = spaceMembersPageSchema
  .extend({ rows: z.array(spaceMemberContactSchema) })
  .strict();
export type SpaceMemberContactsPage = z.infer<typeof spaceMemberContactsPageSchema>;
