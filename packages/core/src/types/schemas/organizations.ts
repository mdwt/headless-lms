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
    createdBy: idSchema,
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

export const orgRoleRefSchema = z
  .object({
    key: z.string().describe('The role key, such as `member` or `instructor`.'),
    name: z.string().describe('The name the organization uses for the role.'),
  })
  .strict();

export const itemRoleSchema = z
  .object({
    contentId: idSchema.describe('The course, download, community or event the role is held on.'),
    contentType: contentTypeSchema,
    title: z.string().describe('The title of that content item.'),
    roleKey: z.string().describe('The key of the role held there.'),
    roleName: z.string().describe('The name the organization uses for that role.'),
  })
  .strict();
export type ItemRole = z.infer<typeof itemRoleSchema>;

export const personListItemSchema = z
  .object({
    id: idSchema.describe('The org user id: the person in this organization.'),
    firstName: z.string().nullable().describe('Null for an invited person and when not set.'),
    lastName: z.string().nullable().describe('Null for an invited person and when not set.'),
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
    status: orgUserStatusSchema.describe(
      '`invited` until the person accepts an invite, `active` from then on. An invited person whose invite was cancelled stays `invited`, with `invitedAt` null, while they hold a grant or a role on a content item; they can join only on a new invite.',
    ),
    joinedAt: z.coerce
      .date()
      .nullable()
      .describe(
        'When the person became active in the organization: when they accepted their invite, or when they were added already active. Null for an invited person.',
      ),
    invitedAt: z.coerce
      .date()
      .nullable()
      .describe(
        'When their pending invite was made. Null without a pending invite; an active person has one while an invite to change their org role is pending.',
      ),
    orgRole: orgRoleRefSchema.describe(
      'Their org role. Member for anyone who was given no other. For an invited person, the role on their pending invite.',
    ),
    isOwner: z.boolean().describe('Whether the person holds the owner role.'),
    items: z
      .array(itemRoleSchema)
      .describe('The roles they hold on content items, oldest first. Empty when they hold none.'),
    entitlementCount: z
      .number()
      .int()
      .describe('How many grants were made to them, whatever the status of each.'),
    avgProgress: z
      .number()
      .int()
      .describe(
        '0 to 100: the mean, over the courses an active grant opens to them, of the share of published activities they completed. 0 without such a course.',
      ),
    lastActiveAt: z.coerce
      .date()
      .nullable()
      .describe('When their progress in any course last changed. Null when they have none.'),
  })
  .strict();
export type PersonListItem = z.infer<typeof personListItemSchema>;

export const personDetailSchema = personListItemSchema;
export type PersonDetail = z.infer<typeof personDetailSchema>;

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
    orgUserId: idSchema.describe('The person who holds the role.'),
    roleKey: z.string().describe('The key of the role they hold on the content item.'),
    roleName: z.string().describe('The name the organization uses for that role.'),
    contentId: idSchema.describe('The content item the role is held on.'),
    contentType: contentTypeSchema,
    firstName: z.string().nullable().describe('Null for an invited person and when not set.'),
    lastName: z.string().nullable().describe('Null for an invited person and when not set.'),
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
    communityMember: z
      .boolean()
      .nullable()
      .describe(
        'On a community, whether the holder can open it: an active grant opens the published community to them, or a role lets them read it. Null on other content.',
      ),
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
    key: z.string().describe('The role key. Assignments and invites refer to it.'),
    name: z.string().describe('The name the organization uses for the role.'),
    description: z.string(),
    base: z
      .string()
      .describe(
        "The key of the deployment role it started from. A deployment role's own key unless the organization added the role.",
      ),
    levels: z
      .array(levelSchema)
      .describe('Where the role can be given: on the org, or on a content item of a type.'),
    team: z.boolean().describe('Whether its holders are shown as team.'),
    permissions: z
      .array(permissionSchema)
      .describe('The permissions the role holds, without the ones they imply.'),
    system: z
      .boolean()
      .describe('True for Owner and Member, which can be renamed and nothing else.'),
    added: z
      .boolean()
      .describe('True for a role the organization added, false for a deployment role.'),
    customized: z
      .boolean()
      .describe('True when the organization renamed, changed or added the role.'),
    holders: z
      .number()
      .int()
      .describe(
        'How many people hold it, each counted once: as their org role, on their pending invite, or on a content item.',
      ),
    givable: z
      .boolean()
      .describe(
        'Whether the role can be given. False for the owner role, which moves only by transfer.',
      ),
  })
  .strict();
export type RoleDetail = z.infer<typeof roleDetailSchema>;

export const rolesQuerySchema = z
  .object({
    grantable: z.boolean().optional(),
  })
  .strict();
export type RolesQuery = z.infer<typeof rolesQuerySchema>;

export const organizationDetailSchema = z
  .object({
    id: idSchema.describe('The id of the organization.'),
    name: z.string().describe('The name of the organization.'),
    slug: z
      .string()
      .describe('The slug of the organization: lowercase letters, digits and hyphens, unique.'),
    createdAt: z.coerce.date().describe('When the organization was created.'),
  })
  .strict();
export type OrganizationDetail = z.infer<typeof organizationDetailSchema>;

export const viewerPermissionsSchema = z
  .object({
    orgUserId: idSchema.describe(
      "The caller's org user id: the caller as a person in this organization.",
    ),
    orgRole: orgRoleRefSchema.describe("The caller's org role. Member when no other was given."),
    isOwner: z
      .boolean()
      .describe(
        'Whether the caller holds the owner role. False for an API key or an app token, whoever made it.',
      ),
    org: z
      .array(permissionSchema)
      .describe(
        'The permissions the caller holds on the whole organization, implied ones included. For an API key or an app token, limited to what the key or the token allows.',
      ),
    content: z
      .record(idSchema, z.array(permissionSchema))
      .describe(
        'The permissions the role the caller holds on one content item gives on that item, implied ones included, keyed by the id of the course, download, community or event. An item the caller holds no role on has no entry, whatever they hold on the whole organization. Empty when the caller holds no role on a content item.',
      ),
  })
  .strict();
export type ViewerPermissions = z.infer<typeof viewerPermissionsSchema>;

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
