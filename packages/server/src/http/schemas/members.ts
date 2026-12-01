import { z } from 'zod';
import type { PeopleQuery as DomainPeopleQuery } from '@headless-lms/core/types';
import {
  levelSchema,
  orgUserStatusSchema,
  peopleSortSchema,
  permissionSchema,
  personDetailSchema,
  personListItemSchema,
  roleDetailSchema,
  roleHolderListItemSchema,
  roleKeySchema,
} from '@headless-lms/core/schemas';
import { ListQuery, PageQuery, manyOf, paginated, type Matches } from './shared.js';

export const PersonListItem = personListItemSchema;
export type PersonListItem = z.infer<typeof PersonListItem>;

export const PersonDetail = personDetailSchema;
export type PersonDetail = z.infer<typeof PersonDetail>;

export const PeopleQuery = ListQuery.extend({
  sort: peopleSortSchema
    .optional()
    .describe(
      'Sort field, `-` for descending. Defaults to name. By a name or email, invited people come after everyone named.',
    ),
  status: manyOf(orgUserStatusSchema)
    .optional()
    .describe(
      'Only people with one of these statuses. Repeat the parameter or separate with commas.',
    ),
  orgRole: manyOf(z.string().max(64))
    .optional()
    .describe(
      'Only people whose org role is one of these role keys, `member` included; for an invited person, the role on their pending invite. Repeat the parameter or separate with commas.',
    ),
  team: z
    .stringbool()
    .optional()
    .describe(
      '`true`: only people who hold an org role other than Member or a role on a content item, or are invited to one. `false`: everyone else.',
    ),
  withoutAccessTo: z
    .string()
    .optional()
    .describe('A content id: only people no active grant opens it to, for a grant picker.'),
});
export type PeopleQuery = z.infer<typeof PeopleQuery>;
type _PeopleQueryMatches = Matches<DomainPeopleQuery, PeopleQuery>;

export const PeoplePage = paginated(PersonListItem);
export type PeoplePage = z.infer<typeof PeoplePage>;

export const OrgUserIdParam = z.object({ orgUserId: z.string() });
export const OrgUserContentParam = z.object({ orgUserId: z.string(), contentId: z.string() });
export const ContentIdParam = z.object({ contentId: z.string() });
export const RoleKeyParam = z.object({ key: z.string() });

export const RoleHolderListItem = roleHolderListItemSchema;
export type RoleHolderListItem = z.infer<typeof RoleHolderListItem>;

export const RoleHoldersQuery = PageQuery;
export const RoleHoldersPage = paginated(RoleHolderListItem);
export type RoleHoldersPage = z.infer<typeof RoleHoldersPage>;

export const SetRole = z.object({ roleKey: roleKeySchema });

export const RoleDetail = roleDetailSchema;
export type RoleDetail = z.infer<typeof RoleDetail>;
export const RoleList = z.array(RoleDetail);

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
