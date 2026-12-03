import { describe, expect, it } from 'vitest';
import { runCase, OWNER, toolSpecs, type ToolCase } from '../test-support.js';
import { organizationTools } from './organization.js';

const NOW = new Date('2026-11-11T10:00:00.000Z');
const PERSON = {
  id: 'ou_9',
  firstName: 'James',
  lastName: 'Park',
  email: 'james@acme.test',
  image: null,
  status: 'active',
  joinedAt: NOW,
  invitedAt: null,
  orgRole: { key: 'instructor', name: 'Tutor' },
  isOwner: false,
  items: [
    {
      contentId: 'crs_1',
      contentType: 'course',
      title: 'Spanish Basics',
      roleKey: 'instructor',
      roleName: 'Tutor',
    },
  ],
  entitlementCount: 2,
  avgProgress: 40,
  lastActiveAt: null,
};
const ROLE = {
  key: 'role_x',
  name: 'Host',
  description: '',
  base: 'moderator',
  levels: ['org', 'community'],
  team: true,
  permissions: ['communities:moderate'],
  system: false,
  added: true,
  customized: true,
  holders: 0,
  givable: true,
};
const HOLDER = {
  orgUserId: 'ou_9',
  roleKey: 'instructor',
  roleName: 'Tutor',
  contentId: 'crs_1',
  contentType: 'course',
  firstName: 'James',
  lastName: 'Park',
  email: 'james@acme.test',
  image: null,
  communityMember: null,
};
const getPerson = {
  service: 'queries.organizations.getPerson',
  expected: ['ou_9', OWNER],
  returns: PERSON,
};
const getRole = {
  service: 'queries.organizations.getRole',
  expected: ['role_x', OWNER],
  returns: ROLE,
};
const cases: ToolCase[] = [
  {
    tool: 'update_organization',
    args: { name: 'Acme', slug: 'acme' },
    service: 'organizations.updateOrganization',
    expected: [{ name: 'Acme', slug: 'acme' }, OWNER],
    returns: undefined,
    reads: {
      service: 'queries.organizations.getOrganization',
      expected: [OWNER],
      returns: { id: 'org_1', name: 'Acme', slug: 'acme', createdAt: NOW },
    },
    shown: { id: 'org_1', name: 'Acme', slug: 'acme', createdAt: NOW.toISOString() },
  },
  {
    tool: 'list_roles',
    args: {},
    service: 'queries.organizations.listRoles',
    expected: [{}, OWNER],
    returns: [ROLE],
    shown: { roles: [ROLE] },
  },
  {
    tool: 'list_roles',
    args: { grantable: 'true' },
    service: 'queries.organizations.listRoles',
    expected: [{ grantable: true }, OWNER],
    returns: [ROLE],
    shown: { roles: [ROLE] },
  },
  {
    tool: 'get_role',
    args: { key: 'role_x' },
    service: 'queries.organizations.getRole',
    expected: ['role_x', OWNER],
    returns: ROLE,
  },
  {
    tool: 'update_role',
    args: { key: 'role_x', name: 'Host' },
    service: 'organizations.updateRole',
    expected: ['role_x', { name: 'Host' }, OWNER],
    returns: undefined,
    reads: getRole,
  },
  {
    tool: 'create_role',
    args: { base: 'moderator', name: 'Host' },
    service: 'organizations.createRole',
    expected: [{ base: 'moderator', name: 'Host' }, OWNER],
    returns: 'role_x',
    reads: getRole,
  },
  {
    tool: 'reset_role',
    args: { key: 'role_x' },
    service: 'organizations.resetRole',
    expected: ['role_x', OWNER],
    returns: undefined,
    reads: getRole,
  },
  {
    tool: 'delete_role',
    args: { key: 'role_x' },
    service: 'organizations.deleteRole',
    expected: ['role_x', OWNER],
    returns: undefined,
  },
  {
    tool: 'list_people',
    args: { search: 'ja', status: 'active,invited', orgRole: ['member'], team: 'true' },
    service: 'queries.organizations.listPeople',
    expected: [
      {
        page: 1,
        pageSize: 20,
        search: 'ja',
        status: ['active', 'invited'],
        orgRole: ['member'],
        team: true,
      },
      OWNER,
    ],
    returns: { rows: [PERSON], total: 1, page: 1, pageSize: 20 },
  },
  {
    tool: 'get_person',
    args: { orgUserId: 'ou_9' },
    service: 'queries.organizations.getPerson',
    expected: ['ou_9', OWNER],
    returns: PERSON,
  },
  {
    tool: 'list_role_holders',
    args: { contentId: 'crs_1', pageSize: 5 },
    service: 'queries.organizations.listRoleHolders',
    expected: ['crs_1', { page: 1, pageSize: 5 }, OWNER],
    returns: { rows: [HOLDER], total: 1, page: 1, pageSize: 5 },
  },
  {
    tool: 'set_org_role',
    args: { orgUserId: 'ou_9', roleKey: 'instructor' },
    service: 'organizations.setOrgRole',
    expected: ['ou_9', 'instructor', OWNER],
    returns: undefined,
    reads: getPerson,
  },
  {
    tool: 'assign_role',
    args: { orgUserId: 'ou_9', contentId: 'crs_1', roleKey: 'instructor' },
    service: 'organizations.assignRole',
    expected: ['ou_9', 'crs_1', 'instructor', OWNER],
    returns: undefined,
    reads: getPerson,
  },
  {
    tool: 'unassign_role',
    args: { orgUserId: 'ou_9', contentId: 'crs_1' },
    service: 'organizations.unassignRole',
    expected: ['ou_9', 'crs_1', OWNER],
    returns: undefined,
    reads: getPerson,
  },
  {
    tool: 'create_invite',
    args: { email: 'sam@acme.test', firstName: 'Sam' },
    service: 'organizations.createInvite',
    expected: [
      { email: 'sam@acme.test', firstName: 'Sam', roleKey: 'member', sendEmail: true },
      OWNER,
      'usr_1',
    ],
    returns: {
      id: 'inv_1',
      orgUserId: 'ou_7',
      orgId: 'org_1',
      email: 'sam@acme.test',
      roleKey: 'member',
      status: 'pending',
      invitedBy: 'usr_1',
      tokenHash: 'hash',
      expiresAt: new Date('2026-11-06T00:00:00.000Z'),
      createdAt: new Date('2026-10-30T00:00:00.000Z'),
      updatedAt: new Date('2026-10-30T00:00:00.000Z'),
    },
    reads: {
      service: 'queries.organizations.getPerson',
      expected: ['ou_7', OWNER],
      returns: { ...PERSON, id: 'ou_7', status: 'invited' },
    },
  },
  {
    tool: 'resend_invite',
    args: { orgUserId: 'ou_9', domain: 'https://club.acme.test/' },
    service: 'organizations.resendInvite',
    expected: ['ou_9', OWNER, 'usr_1', 'https://club.acme.test'],
    returns: undefined,
  },
  {
    tool: 'cancel_invite',
    args: { orgUserId: 'ou_9' },
    service: 'organizations.cancelInvite',
    expected: ['ou_9', OWNER],
    returns: undefined,
  },
  {
    tool: 'remove_person',
    args: { orgUserId: 'ou_9' },
    service: 'organizations.removePerson',
    expected: ['ou_9', OWNER],
    returns: undefined,
  },
];

describe('organization tools', () => {
  it('name their operation and hints', () => {
    expect(toolSpecs(organizationTools)).toEqual([
      ['update_organization', 'write', true, false],
      ['list_roles', 'read', true, false],
      ['get_role', 'read', true, false],
      ['update_role', 'write', true, false],
      ['create_role', 'write', false, false],
      ['reset_role', 'destructive', true, false],
      ['delete_role', 'destructive', false, false],
      ['list_people', 'read', true, false],
      ['get_person', 'read', true, false],
      ['list_role_holders', 'read', true, false],
      ['set_org_role', 'write', true, false],
      ['assign_role', 'write', true, false],
      ['unassign_role', 'destructive', true, false],
      ['create_invite', 'write', false, true],
      ['resend_invite', 'write', false, true],
      ['cancel_invite', 'destructive', false, false],
      ['remove_person', 'destructive', false, false],
    ]);
  });

  it.each(cases)('$tool calls $service once', (c) => runCase(organizationTools, c));
});
