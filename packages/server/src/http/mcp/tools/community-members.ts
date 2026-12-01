import {
  CommunityIdParam,
  CommunityMembersPage,
  CommunityMembersQuery,
  CommunitySpaceParam,
  OrgUserBody,
  SpaceMember,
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
      'Page through the members of a community: everyone an active grant opens the published community to, directly or through a bundle, and everyone who holds communities:read on it. Each person comes with their name, display name, headline, bio, photo, whether they are team there and under which role name, and whether they open every space; the email only with people:read. Search by name (and email with people:read), filter by team (true or false), by notInSpace (a space id: people who can still be placed in it) or leave out ids with excluding. Sort by name, firstName or lastName, with - in front for descending. For a holder of communities:read or communities:moderate on the community, or a member of it.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: CommunityMembersQuery.extend(CommunityIdParam.shape),
    output: CommunityMembersPage,
    call: ({ communityId, ...query }, { container, caller }) =>
      container.queries.entitlements.listCommunityMembers(communityId, query, caller.actor),
  }),
  defineTool({
    name: 'list_space_members',
    title: 'List space members',
    description:
      'Page through the placements of a space: each with its status (requested, invited, active or revoked), source, dates and the person joined in, and counts per status. A member of the community who holds communities:moderate on it sees every placement; anyone else who can open the space sees active members only. People who open every space through their role are not listed. Filter by status, search by name (and email with people:read), sort by createdAt, updatedAt or name, with - in front for descending.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: SpaceMembersQuery.extend(CommunitySpaceParam.shape),
    output: SpaceMembersPage,
    call: ({ communityId, spaceId, ...query }, { container, caller }) =>
      container.queries.entitlements.listSpaceMembers(communityId, spaceId, query, caller.actor),
  }),
  defineTool({
    name: 'add_space_member',
    title: 'Add space member',
    description:
      'Place a member of the community straight into a space as an active member, with no request or invitation. Not for a space open to all members, one that is full, or a person who opens every space. Needs communities:moderate on the community. Returns the placement as list_space_members shows it.',
    kind: 'write',
    idempotent: false,
    openWorld: false,
    input: OrgUserBody.extend(CommunitySpaceParam.shape),
    output: SpaceMember,
    call: async ({ communityId, spaceId, orgUserId }, { container, caller }) => {
      await container.entitlements.addSpaceMember(communityId, spaceId, orgUserId, caller.actor);
      return container.queries.entitlements.getSpaceMember(
        communityId,
        spaceId,
        orgUserId,
        caller.actor,
      );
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
    input: OrgUserBody.extend(CommunitySpaceParam.shape),
    output: SpaceMember,
    call: async ({ communityId, spaceId, orgUserId }, { container, caller }) => {
      await container.entitlements.invite(communityId, spaceId, orgUserId, caller.actor);
      return container.queries.entitlements.getSpaceMember(
        communityId,
        spaceId,
        orgUserId,
        caller.actor,
      );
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
    call: async ({ communityId, spaceId, orgUserId }, { container, caller }) => {
      await container.entitlements.approve(communityId, spaceId, orgUserId, caller.actor);
      return container.queries.entitlements.getSpaceMember(
        communityId,
        spaceId,
        orgUserId,
        caller.actor,
      );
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
    call: async ({ communityId, spaceId, orgUserId }, { container, caller }) => {
      await container.entitlements.decline(communityId, spaceId, orgUserId, caller.actor);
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
    call: async ({ communityId, spaceId, orgUserId }, { container, caller }) => {
      await container.entitlements.remove(communityId, spaceId, orgUserId, caller.actor);
      return container.queries.entitlements.getSpaceMember(
        communityId,
        spaceId,
        orgUserId,
        caller.actor,
      );
    },
  }),
];
