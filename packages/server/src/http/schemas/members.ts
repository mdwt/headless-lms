import { z } from 'zod';
import type {
  PeopleQuery as DomainPeopleQuery,
  RoleHoldersQuery as DomainRoleHoldersQuery,
  RolesQuery as DomainRolesQuery,
} from '@headless-lms/core/types';
import {
  idSchema,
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
import { ListQuery, PageQuery, manyOf, paginated, queryBoolean, type Matches } from './shared.js';

export const PersonListItem = personListItemSchema;
export type PersonListItem = z.infer<typeof PersonListItem>;

export const PersonDetail = personDetailSchema;
export type PersonDetail = z.infer<typeof PersonDetail>;

export const PeopleQuery = ListQuery.extend({
  search: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe(
      "Keeps people whose first name, last name, full name, display name or email contains this text, ignoring case. An invited person matches only on the name and the email of the organization's invite.",
    ),
  email: z
    .string()
    .trim()
    .min(1)
    .max(320)
    .optional()
    .describe(
      "Keeps the person whose email is exactly this address, ignoring case. An invited person matches on the email of the organization's invite.",
    ),
  sort: peopleSortSchema
    .optional()
    .describe(
      'Sort key, with `-` in front for descending; `name` when absent. `name`: first name, then last name. `lastName`: last name, then first name. `email`: email. With these three, invited people come after everyone else, by email. `role`: the name of the org role. `status`: active before invited. `joinedAt`: when the person joined; invited people come after everyone else in both directions, ordered among themselves by when they were invited in the same direction. `invitedAt`, `lastActiveAt`: that date, people without one last. `entitlementCount`, `avgProgress`: that figure.',
    ),
  status: manyOf(orgUserStatusSchema)
    .optional()
    .describe(
      'Keeps people with one of these statuses, `active` or `invited`. Repeat the parameter or separate the values with commas.',
    ),
  orgRole: manyOf(z.string().max(64))
    .optional()
    .describe(
      'Keeps people whose org role is one of these role keys, `member` included. For an invited person the org role is the one on their pending invite. Roles held on content items do not count. Repeat the parameter or separate the values with commas.',
    ),
  team: queryBoolean()
    .optional()
    .describe(
      "`true` keeps people whose org role, or a role they hold on any content item, is marked as team (the role's `team` flag); for an invited person the org role is the one on their pending invite. `false` keeps everyone else.",
    ),
  withoutAccessTo: idSchema
    .optional()
    .describe(
      'The id of a course, download, community or event. Keeps people no active grant opens it to, directly or through a bundle.',
    ),
}).strict();
export type PeopleQuery = z.infer<typeof PeopleQuery>;
type _PeopleQueryMatches = Matches<DomainPeopleQuery, PeopleQuery>;

export const PeoplePage = paginated(PersonListItem);
export type PeoplePage = z.infer<typeof PeoplePage>;

export const OrgUserIdParam = z.object({
  orgUserId: z.string().describe('The org user id of the person.'),
});
export const OrgUserContentParam = z.object({
  orgUserId: z.string().describe('The org user id of the person.'),
  contentId: z.string().describe('The id of the content item.'),
});
export const ContentIdParam = z.object({
  contentId: z.string().describe('The id of the content item.'),
});
export const RoleKeyParam = z.object({
  key: z.string().describe("The role's key, such as `admin` or one the organization defined."),
});

export const RoleHolderListItem = roleHolderListItemSchema;
export type RoleHolderListItem = z.infer<typeof RoleHolderListItem>;

export const RoleHoldersQuery = PageQuery;
type _RoleHoldersQueryMatches = Matches<DomainRoleHoldersQuery, z.infer<typeof RoleHoldersQuery>>;
export const RoleHoldersPage = paginated(RoleHolderListItem);
export type RoleHoldersPage = z.infer<typeof RoleHoldersPage>;

export const SetRole = z
  .object({
    roleKey: roleKeySchema.describe(
      'The key of the role to give, such as `member`, `instructor` or a role the organization added.',
    ),
  })
  .strict();

export const RoleDetail = roleDetailSchema;
export type RoleDetail = z.infer<typeof RoleDetail>;
export const RoleList = z.array(RoleDetail);
export const RolesQuery = z
  .object({
    grantable: queryBoolean()
      .optional()
      .describe(
        '`true` keeps the roles whose every permission the caller holds on the organization or on any content item: the roles the caller can put on an API key. Member, which holds no permission, is always kept. Needs `api_keys:write` and a signed-in person, not an API key or app token.',
      ),
  })
  .strict();
type _RolesQueryMatches = Matches<DomainRolesQuery, z.infer<typeof RolesQuery>>;

const PermissionChoices = z
  .partialRecord(permissionSchema, z.boolean())
  .describe(
    "Changes to the role's permissions: `true` gives the permission, `false` takes it away. A permission left out keeps the setting it has, which for a new role is the base role's. A permission that does not fit the role's levels is not held.",
  );
const RoleLevels = z
  .array(levelSchema)
  .min(1)
  .describe(
    'Where the role can be given: `org`, or a content type (`course`, `download`, `community`, `event`).',
  );
const RoleTeam = z.boolean().describe("Whether the role's holders are shown as team.");

export const UpdateRole = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    description: z.string().trim().max(240).optional(),
    levels: RoleLevels.optional(),
    team: RoleTeam.optional(),
    permissions: PermissionChoices.optional(),
  })
  .strict();

export const CreateRole = z
  .object({
    base: roleKeySchema.describe(
      'The key of the deployment role the new role starts from, such as `moderator`; not `owner` or `member`.',
    ),
    name: z.string().trim().min(1).max(60),
    description: z.string().trim().max(240).optional(),
    levels: RoleLevels.optional(),
    team: RoleTeam.optional(),
    permissions: PermissionChoices.optional(),
  })
  .strict();

export const TransferOwnership = z
  .object({
    newOwnerOrgUserId: z.string().min(1),
    previousOwnerRoleKey: roleKeySchema.optional(),
  })
  .strict();
