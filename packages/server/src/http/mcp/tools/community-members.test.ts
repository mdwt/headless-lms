import { describe, expect, it } from 'vitest';
import { OWNER, runCase, toolSpecs, type ToolCase } from '../test-support.js';
import { communityMemberTools } from './community-members.js';

const AT = new Date('2026-11-11T10:00:00.000Z');
const PERSON = {
  orgUserId: 'ou_9',
  firstName: 'James',
  lastName: 'Park',
  displayName: 'James Park',
  headline: null,
  bio: null,
  image: null,
  team: false,
  roleName: null,
};
const PLACEMENT = {
  id: 'spm_1',
  ...PERSON,
  status: 'active',
  source: 'manual',
  createdAt: AT,
  updatedAt: AT,
};
const EMAIL = { email: 'james@example.com' };
const placement = { spaceId: 'spc_1', orgUserId: 'ou_9' };
const readBack = {
  service: 'queries.entitlements.getSpaceMember',
  expected: ['spc_1', 'ou_9', OWNER],
  returns: PLACEMENT,
};

const cases: ToolCase[] = [
  {
    tool: 'list_community_members',
    args: { communityId: 'cmy_1', search: 'sam', team: 'true' },
    service: 'queries.entitlements.listCommunityMembers',
    expected: ['cmy_1', { page: 1, pageSize: 20, search: 'sam', team: true }, OWNER],
    returns: { rows: [{ ...PERSON, opensEverySpace: false }], total: 1, page: 1, pageSize: 20 },
  },
  {
    tool: 'list_community_member_contacts',
    args: { communityId: 'cmy_1', search: 'james@' },
    service: 'queries.entitlements.listCommunityMemberContacts',
    expected: ['cmy_1', { page: 1, pageSize: 20, search: 'james@' }, OWNER],
    returns: {
      rows: [{ ...PERSON, ...EMAIL, opensEverySpace: false }],
      total: 1,
      page: 1,
      pageSize: 20,
    },
  },
  {
    tool: 'get_community_member',
    args: { communityId: 'cmy_1', orgUserId: 'ou_9' },
    service: 'queries.entitlements.getCommunityMember',
    expected: ['cmy_1', 'ou_9', OWNER],
    returns: { ...PERSON, opensEverySpace: false },
  },
  {
    tool: 'list_space_members',
    args: { spaceId: 'spc_1', page: 2, status: 'active' },
    service: 'queries.entitlements.listSpaceMembers',
    expected: ['spc_1', { page: 2, pageSize: 20, status: 'active' }, OWNER],
    returns: {
      rows: [PLACEMENT],
      total: 21,
      page: 2,
      pageSize: 20,
      counts: { requested: 0, invited: 0, active: 21, revoked: 0 },
    },
  },
  {
    tool: 'list_space_member_contacts',
    args: { spaceId: 'spc_1', status: 'requested' },
    service: 'queries.entitlements.listSpaceMemberContacts',
    expected: ['spc_1', { page: 1, pageSize: 20, status: 'requested' }, OWNER],
    returns: {
      rows: [{ ...PLACEMENT, ...EMAIL }],
      total: 1,
      page: 1,
      pageSize: 20,
      counts: { requested: 1, invited: 0, active: 0, revoked: 0 },
    },
  },
  {
    tool: 'add_space_member',
    args: placement,
    service: 'entitlements.addSpaceMember',
    expected: ['spc_1', 'ou_9', OWNER],
    reads: readBack,
  },
  {
    tool: 'invite_space_member',
    args: placement,
    service: 'entitlements.invite',
    expected: ['spc_1', 'ou_9', OWNER],
    reads: readBack,
  },
  {
    tool: 'approve_space_request',
    args: placement,
    service: 'entitlements.approve',
    expected: ['spc_1', 'ou_9', OWNER],
    reads: readBack,
  },
  {
    tool: 'decline_space_request',
    args: placement,
    service: 'entitlements.decline',
    expected: ['spc_1', 'ou_9', OWNER],
    shown: undefined,
  },
  {
    tool: 'remove_space_member',
    args: placement,
    service: 'entitlements.remove',
    expected: ['spc_1', 'ou_9', OWNER],
    reads: readBack,
  },
];

describe('community member tools', () => {
  it('name the core method they call and their hints', () => {
    expect(toolSpecs(communityMemberTools)).toEqual([
      ['list_community_members', 'read', true, false],
      ['list_community_member_contacts', 'read', true, false],
      ['get_community_member', 'read', true, false],
      ['list_space_members', 'read', true, false],
      ['list_space_member_contacts', 'read', true, false],
      ['add_space_member', 'write', false, false],
      ['invite_space_member', 'write', false, true],
      ['approve_space_request', 'write', true, false],
      ['decline_space_request', 'write', true, false],
      ['remove_space_member', 'destructive', true, false],
    ]);
  });

  it.each(cases)('$tool calls $service once', (c) => runCase(communityMemberTools, c));
});
