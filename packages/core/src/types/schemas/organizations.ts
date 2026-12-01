import { z } from 'zod';
import { idSchema, emailSchema } from './shared.js';
import { contentTypeSchema } from './content.js';
import { domainSchema } from './apps.js';

export const levelSchema = z.union([z.literal('org'), z.lazy(() => contentTypeSchema)]);
export type Level = z.infer<typeof levelSchema>;

export const PERMISSION_KEYS = [
  'organizations:read',
  'organizations:write',
  'api_keys:read',
  'api_keys:write',
  'api_keys:delete',
  'notification_categories:read',
  'notification_categories:write',
  'integrations:read',
  'integrations:write',
  'integrations:delete',
  'analytics:read',
  'people:read',
  'people:write',
  'people:delete',
  'roles:read',
  'roles:write',
  'roles:delete',
  'access:read',
  'access:write',
  'bundles:read',
  'bundles:write',
  'bundles:delete',
  'media:read',
  'media:write',
  'media:delete',
  'courses:read',
  'courses:write',
  'courses:delete',
  'courses:moderate',
  'progress:read',
  'downloads:read',
  'downloads:write',
  'downloads:delete',
  'communities:read',
  'communities:write',
  'communities:delete',
  'communities:moderate',
  'events:read',
  'events:write',
  'events:delete',
  'automations:read',
  'automations:write',
  'automations:delete',
] as const;

export const permissionSchema = z.enum(PERMISSION_KEYS);
export type Permission = z.infer<typeof permissionSchema>;

export const roleKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(
    /^[a-z][a-zA-Z0-9_]*$/,
    'A role key starts with a lowercase letter and holds letters, digits and underscores',
  );
export type RoleKey = z.infer<typeof roleKeySchema>;

export const orgRoleRowSchema = z
  .object({
    id: idSchema,
    orgId: idSchema,
    key: z.string(),
    name: z.string().nullable(),
    description: z.string().nullable(),
    base: z.string(),
    levels: z.array(levelSchema).nullable(),
    permissions: z.record(z.string(), z.boolean()),
    team: z.boolean().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type OrgRoleRow = z.output<typeof orgRoleRowSchema>;

export const roleAssignmentSchema = z
  .object({
    id: idSchema,
    orgId: idSchema,
    orgUserId: idSchema,
    roleKey: z.string(),
    contentId: idSchema.nullable(),
    contentType: z.lazy(() => contentTypeSchema).nullable(),
    assignedBy: z.string(),
    createdAt: z.coerce.date(),
  })
  .strict();
export type RoleAssignment = z.output<typeof roleAssignmentSchema>;

export const orgUserStatusSchema = z.enum(['invited', 'active']);
export type OrgUserStatus = z.infer<typeof orgUserStatusSchema>;

export const organizationMetadataSchema = z.record(z.string(), z.string());
export type OrganizationMetadata = z.output<typeof organizationMetadataSchema>;

export const organizationSchema = z
  .object({
    id: idSchema,
    externalId: idSchema.nullable(),
    name: z.string(),
    slug: z.string(),
    ownerId: idSchema,
    metadata: organizationMetadataSchema,
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type Organization = z.output<typeof organizationSchema>;
export type OrganizationInput = z.input<typeof organizationSchema>;

export const orgUserSchema = z
  .object({
    id: idSchema,
    orgId: idSchema,
    userId: idSchema,
    status: orgUserStatusSchema,
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type OrgUser = z.output<typeof orgUserSchema>;
export type OrgUserInput = z.input<typeof orgUserSchema>;

export const orgUserProfileSchema = z
  .object({
    id: idSchema,
    status: orgUserStatusSchema,
    firstName: z.string().nullable(),
    lastName: z.string().nullable(),
    email: emailSchema.nullable(),
    image: z.string().nullable(),
    displayName: z.string().nullable(),
    headline: z.string().nullable(),
    bio: z.string().nullable(),
    imageAssetOrgId: idSchema.nullable(),
    imageAssetId: idSchema.nullable(),
  })
  .strict();
export type OrgUserProfile = z.infer<typeof orgUserProfileSchema>;

export const orgRoleRefSchema = z.object({ key: z.string(), name: z.string() }).strict();

export const itemRoleSchema = z
  .object({
    contentId: idSchema,
    contentType: contentTypeSchema,
    title: z.string(),
    roleKey: z.string(),
    roleName: z.string(),
  })
  .strict();
export type ItemRole = z.infer<typeof itemRoleSchema>;

export const personListItemSchema = z
  .object({
    id: idSchema,
    firstName: z.string().nullable(),
    lastName: z.string().nullable(),
    email: z
      .string()
      .nullable()
      .describe("An invited person's email is the one on the organization's own invite."),
    image: z.string().nullable().describe('The profile photo the person set; null when invited.'),
    status: orgUserStatusSchema,
    joinedAt: z.coerce.date().nullable().describe('Null until the person accepts their invite.'),
    invitedAt: z.coerce.date().nullable().describe('When their pending invite was made.'),
    orgRole: orgRoleRefSchema.describe(
      'Their org role by the name the organization uses; for an invited person, the role on their pending invite.',
    ),
    isOwner: z.boolean(),
    items: z.array(itemRoleSchema).describe('The roles they hold on content items.'),
    entitlementCount: z.number().int().describe('The grants made to them, whatever their status.'),
    avgProgress: z
      .number()
      .int()
      .describe('0-100, the mean over the courses they can open of the share they completed.'),
    lastActiveAt: z.coerce.date().nullable().describe('Their newest progress in any course.'),
  })
  .strict();
export type PersonListItem = z.output<typeof personListItemSchema>;

export const personDetailSchema = personListItemSchema;
export type PersonDetail = z.output<typeof personDetailSchema>;

export const peopleSortSchema = z.enum([
  'name',
  '-name',
  'firstName',
  '-firstName',
  'lastName',
  '-lastName',
  'email',
  '-email',
  'role',
  '-role',
  'status',
  '-status',
  'joinedAt',
  '-joinedAt',
  'invitedAt',
  '-invitedAt',
  'entitlementCount',
  '-entitlementCount',
  'avgProgress',
  '-avgProgress',
  'lastActiveAt',
  '-lastActiveAt',
]);
export type PeopleSort = z.infer<typeof peopleSortSchema>;

export const peopleQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    search: z.string().optional(),
    sort: peopleSortSchema.optional(),
    status: z.array(orgUserStatusSchema).optional(),
    orgRole: z.array(z.string()).optional(),
    team: z.boolean().optional(),
    withoutAccessTo: idSchema.optional(),
  })
  .strict();
export type PeopleQuery = z.infer<typeof peopleQuerySchema>;

export const roleHolderListItemSchema = z
  .object({
    orgUserId: idSchema,
    roleKey: z.string(),
    roleName: z.string(),
    contentId: idSchema,
    contentType: contentTypeSchema,
    firstName: z.string().nullable(),
    lastName: z.string().nullable(),
    email: z
      .string()
      .nullable()
      .describe("An invited person's email is the one on the organization's own invite."),
    image: z.string().nullable(),
    communityMember: z
      .boolean()
      .nullable()
      .describe('On a community, whether the holder can open it; null on other content.'),
  })
  .strict();
export type RoleHolderListItem = z.infer<typeof roleHolderListItemSchema>;

export const roleHoldersQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
  })
  .strict();
export type RoleHoldersQuery = z.infer<typeof roleHoldersQuerySchema>;

export const roleDetailSchema = z
  .object({
    key: z.string(),
    name: z.string(),
    description: z.string(),
    base: z.string(),
    levels: z.array(levelSchema),
    team: z.boolean(),
    permissions: z.array(permissionSchema),
    system: z.boolean(),
    added: z.boolean(),
    customized: z.boolean(),
    holders: z
      .number()
      .int()
      .describe(
        'The people who hold it: as their org role, on their pending invite, or on a content item.',
      ),
    givable: z
      .boolean()
      .describe(
        'Whether the role can be given. False for the owner role, which moves only by transfer.',
      ),
  })
  .strict();
export type RoleDetail = z.infer<typeof roleDetailSchema>;

export const inviteSchema = z
  .object({
    id: idSchema,
    orgId: idSchema,
    email: emailSchema,
    roleKey: z.string(),
    status: z.enum(['pending', 'accepted', 'rejected', 'canceled']),
    invitedBy: idSchema,
    tokenHash: z.string().nullable(),
    expiresAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type Invite = z.output<typeof inviteSchema>;
export type InviteInput = z.input<typeof inviteSchema>;

export const newOrganizationInputSchema = z
  .object({
    name: z.string(),
    slug: z.string(),
    logo: z.string().optional(),
  })
  .strict();
export type NewOrganizationInput = z.infer<typeof newOrganizationInputSchema>;

export const addOrgUserInputSchema = z
  .object({
    orgId: idSchema,
    userId: idSchema,
  })
  .strict();
export type AddOrgUserInput = z.infer<typeof addOrgUserInputSchema>;

export const createOrgUserInputSchema = z
  .object({
    orgId: idSchema,
    userId: idSchema,
    status: orgUserStatusSchema.optional(),
  })
  .strict();
export type CreateOrgUserInput = z.infer<typeof createOrgUserInputSchema>;

export const updateOrgUserInputSchema = z
  .object({
    status: orgUserStatusSchema.optional(),
  })
  .strict();
export type UpdateOrgUserInput = z.infer<typeof updateOrgUserInputSchema>;

export const createInviteInputSchema = z
  .object({
    email: emailSchema,
    roleKey: roleKeySchema.default('member'),
    firstName: z.string().optional(),
    lastName: z.string().optional(),
    sendEmail: z.boolean().optional(),
    domain: domainSchema.optional(),
  })
  .strict();
export type CreateInviteInput = z.input<typeof createInviteInputSchema>;

export const acceptInviteInputSchema = z
  .object({
    token: z.string().trim().min(1),
    authUserId: idSchema,
    email: emailSchema,
  })
  .strict();
export type AcceptInviteInput = z.infer<typeof acceptInviteInputSchema>;
