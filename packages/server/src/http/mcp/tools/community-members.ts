import {
  CommunityIdParam,
  CommunityMemberContactsPage,
  CommunityMemberDetail,
  CommunityMemberParam,
  CommunityMembersPage,
  CommunityMembersQuery,
  OrgUserBody,
  SpaceIdParam,
  SpaceMember,
  SpaceMemberContactsPage,
  SpaceMemberParam,
  SpaceMembersPage,
  SpaceMembersQuery,
} from '../../schemas/index.js';
import { defineTool, type Tool } from '../tool.js';

export const communityMemberTools: Tool[] = [
  defineTool({
    name: 'list_community_members',
    title: 'List community members',
    description:
      'Page through the members of a community: everyone an active grant opens the published community to, directly or through a bundle, and everyone who holds communities:read on it. Each person comes with their name, display name, headline, bio, photo, whether they are team there and under which role name, and whether they open every space. No email address: list_community_member_contacts has it. Search by name, filter by team (true or false), by notInSpace (a space id: people who can still be placed in it) or leave out ids with excluding. Sort by name, firstName or lastName, with - in front for descending. For a member of the community only; anyone else, a holder of communities:moderate who is not a member included, gets not found, as for a community that does not exist.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: CommunityMembersQuery.extend(CommunityIdParam.shape),
    output: CommunityMembersPage,
    call: ({ communityId, ...query }, { container, caller }) =>
      container.queries.entitlements.listCommunityMembers(communityId, query, caller.actor),
  }),
  defineTool({
    name: 'list_community_member_contacts',
    title: 'List community member contacts',
    description:
      'Page through the members of a community as list_community_members does, with the email address of each person. Search also matches the email. Needs communities:moderate on the community, held by a member of it.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: CommunityMembersQuery.extend(CommunityIdParam.shape),
    output: CommunityMemberContactsPage,
    call: ({ communityId, ...query }, { container, caller }) =>
      container.queries.entitlements.listCommunityMemberContacts(communityId, query, caller.actor),
  }),
  defineTool({
    name: 'get_community_member',
    title: 'Get community member',
    description:
      'Read one member of a community by their org user id: the row list_community_members returns for them. For a member of the community only; anyone else gets not found, as for a community that does not exist. Not found too when the person is not a member of the community.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: CommunityMemberParam,
    output: CommunityMemberDetail,
    call: ({ communityId, orgUserId }, { container, caller }) =>
      container.queries.entitlements.getCommunityMember(communityId, orgUserId, caller.actor),
  }),
  defineTool({
    name: 'list_space_members',
    title: 'List space members',
    description:
      'Page through the placements of a space: each with its status (requested, invited, active or revoked), source, dates and the person joined in, and counts per status. A member of the community who holds communities:moderate on it sees every placement; anyone else who can open the space sees active members only. People who open every space through their role are not listed, nor active placements of people who no longer hold the community. No email address: list_space_member_contacts has it. Filter by status, search by name, sort by createdAt, updatedAt or name, with - in front for descending.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: SpaceMembersQuery.extend(SpaceIdParam.shape),
    output: SpaceMembersPage,
    call: ({ spaceId, ...query }, { container, caller }) =>
      container.queries.entitlements.listSpaceMembers(spaceId, query, caller.actor),
  }),
  defineTool({
    name: 'list_space_member_contacts',
    title: 'List space member contacts',
    description:
      'Page through the placements of a space as list_space_members does, with the email address of each person. Search also matches the email. Needs communities:moderate on the community, held by a member of it.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: SpaceMembersQuery.extend(SpaceIdParam.shape),
    output: SpaceMemberContactsPage,
    call: ({ spaceId, ...query }, { container, caller }) =>
      container.queries.entitlements.listSpaceMemberContacts(spaceId, query, caller.actor),
  }),
  defineTool({
    name: 'add_space_member',
    title: 'Add space member',
    description:
      'Place a member of the community straight into a space as an active member, with no request or invitation. Not for a space open to all members, one that is full, or a person who opens every space. Needs communities:moderate on the community. Returns the placement as list_space_members shows it.',
    kind: 'write',
    idempotent: false,
    openWorld: false,
    input: OrgUserBody.extend(SpaceIdParam.shape),
    output: SpaceMember,
    call: async ({ spaceId, orgUserId }, { container, caller }) => {
      await container.entitlements.addSpaceMember(spaceId, orgUserId, caller.actor);
      return container.queries.entitlements.getSpaceMember(spaceId, orgUserId, caller.actor);
    },
  }),
  defineTool({
    name: 'invite_space_member',
    title: 'Invite space member',
    description:
      'Invite a member of the community into an invite-only space. They are notified and join when they accept. Needs communities:moderate on the community. Returns the invited placement as list_space_members shows it.',
    kind: 'write',
    idempotent: false,
    openWorld: true,
    input: OrgUserBody.extend(SpaceIdParam.shape),
    output: SpaceMember,
    call: async ({ spaceId, orgUserId }, { container, caller }) => {
      await container.entitlements.invite(spaceId, orgUserId, caller.actor);
      return container.queries.entitlements.getSpaceMember(spaceId, orgUserId, caller.actor);
    },
  }),
  defineTool({
    name: 'approve_space_request',
    title: 'Approve space request',
    description:
      "Approve a person's request to join a space, making them an active member. Not when the space is full. Needs communities:moderate on the community. Returns the placement as list_space_members shows it.",
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: SpaceMemberParam,
    output: SpaceMember,
    call: async ({ spaceId, orgUserId }, { container, caller }) => {
      await container.entitlements.approve(spaceId, orgUserId, caller.actor);
      return container.queries.entitlements.getSpaceMember(spaceId, orgUserId, caller.actor);
    },
  }),
  defineTool({
    name: 'decline_space_request',
    title: 'Decline space request',
    description:
      "Decline a person's request to join a space. The request is deleted and they can ask again. Needs communities:moderate on the community.",
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: SpaceMemberParam,
    call: async ({ spaceId, orgUserId }, { container, caller }) => {
      await container.entitlements.decline(spaceId, orgUserId, caller.actor);
    },
  }),
  defineTool({
    name: 'remove_space_member',
    title: 'Remove space member',
    description:
      'Remove a person from a space, whether they are a member, asked to join or were invited. Their access to the community stays. Not for a space open to all members. Needs communities:moderate on the community. Returns the revoked placement as list_space_members shows it.',
    kind: 'destructive',
    idempotent: true,
    openWorld: false,
    input: SpaceMemberParam,
    output: SpaceMember,
    call: async ({ spaceId, orgUserId }, { container, caller }) => {
      await container.entitlements.remove(spaceId, orgUserId, caller.actor);
      return container.queries.entitlements.getSpaceMember(spaceId, orgUserId, caller.actor);
    },
  }),
];
