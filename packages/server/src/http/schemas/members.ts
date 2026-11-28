import { z } from 'zod';
import {
  contentTypeSchema,
  levelSchema,
  permissionSchema,
  roleKeySchema,
} from '@headless-lms/core/schemas';
import {
  ROLE_HOLDER_SORTS,
  TEAM_SORTS,
  type RoleHolder as DomainRoleHolder,
} from '@headless-lms/core/organizations';
import { ListQuery, paginated, OrgUserProfileSchema, sortSchema, type Matches } from './shared.js';

export const MemberStatus = z.enum(['active', 'invited']);
export type MemberStatus = z.infer<typeof MemberStatus>;

export const RoleRef = z.object({ key: z.string(), name: z.string() });

export const ItemRole = z.object({
  contentId: z.string(),
  contentType: contentTypeSchema,
  title: z.string().nullable().describe('Null when the caller cannot read the item.'),
  roleKey: z.string(),
  roleName: z.string(),
});

export const Member = OrgUserProfileSchema.extend({
  orgRole: RoleRef,
  isOwner: z.boolean(),
  items: z.array(ItemRole),
  status: MemberStatus,
  joinedAt: z.string().nullable(),
  invitedAt: z.string().nullable(),
});
export type Member = z.infer<typeof Member>;

export const MembersQuery = ListQuery.extend({
  sort: sortSchema(TEAM_SORTS)
    .optional()
    .describe(
      'Sort field, `-` for descending. Defaults to `name`. People without a name sort last; on `joinedAt`, invited people sort last.',
    ),
  roleKey: z.string().optional(),
  status: MemberStatus.optional(),
});
export type MembersQuery = z.infer<typeof MembersQuery>;

export const MembersPage = paginated(Member);
export type MembersPage = z.infer<typeof MembersPage>;

export const OrgUserIdParam = z.object({ orgUserId: z.string() });
export const OrgUserContentParam = z.object({ orgUserId: z.string(), contentId: z.string() });
export const ContentIdParam = z.object({ contentId: z.string() });
export const RoleKeyParam = z.object({ key: z.string() });

export const Assignment = z.object({
  orgUserId: z.string(),
  roleKey: z.string(),
  roleName: z.string(),
  contentId: z.string().nullable(),
  contentType: contentTypeSchema.nullable(),
});
export const AssignmentList = z.array(Assignment);

export const RoleHolder = Assignment.omit({ orgUserId: true }).extend({
  person: OrgUserProfileSchema,
  hasCommunityAccess: z
    .boolean()
    .nullable()
    .describe(
      'On a community, whether the holder has access to it, directly or through a bundle; null on other content.',
    ),
});
type _RoleHolderMatches = Matches<DomainRoleHolder, z.infer<typeof RoleHolder>> &
  Matches<z.infer<typeof RoleHolder>, DomainRoleHolder>;
export const RoleHoldersPage = paginated(RoleHolder);
export const RoleHoldersQuery = ListQuery.extend({
  sort: sortSchema(ROLE_HOLDER_SORTS)
    .optional()
    .describe(
      'Sort field, `-` for descending. Defaults to `name`. People without a name sort last.',
    ),
});

export const SetRole = z.object({ roleKey: roleKeySchema });

export const OrgRoleView = z.object({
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
  holders: z.number().int(),
  givable: z
    .boolean()
    .describe(
      'Whether the role can be given. False for the owner role, which moves only by transfer.',
    ),
});
export const OrgRoleList = z.array(OrgRoleView);

const PermissionChoices = z.partialRecord(permissionSchema, z.boolean());

export const UpdateRole = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    description: z.string().trim().max(240).optional(),
    levels: z.array(levelSchema).min(1).optional(),
    team: z.boolean().optional(),
    permissions: PermissionChoices.optional(),
  })
  .strict();

export const CreateRole = z
  .object({
    base: roleKeySchema,
    name: z.string().trim().min(1).max(60),
    description: z.string().trim().max(240).optional(),
    levels: z.array(levelSchema).min(1).optional(),
    team: z.boolean().optional(),
    permissions: PermissionChoices.optional(),
  })
  .strict();

export const TransferOwnership = z
  .object({
    newOwnerOrgUserId: z.string().min(1),
    previousOwnerRoleKey: roleKeySchema.optional(),
  })
  .strict();
