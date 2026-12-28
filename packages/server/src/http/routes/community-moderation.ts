import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Container } from '../../app/container.js';
import { resolveActor } from '../scope.js';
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
  refusals,
} from '../schemas/index.js';

export async function communityModerationRoutes(
  app: FastifyInstance,
  container: Container,
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const queries = container.queries.entitlements;
  const tags = ['Communities'];

  r.route({
    method: 'GET',
    url: '/api/communities/:communityId/members',
    schema: {
      operationId: 'listCommunityMembers',
      tags,
      summary: 'List the members of a community',
      description:
        'For a member of the community; anyone else gets 404, as for a community that does not exist, a holder of `communities:moderate` who is not a member included. A member is a person an active grant opens the published community to, directly or through a bundle, or who holds `communities:read` on it. Each row is one person with their name, display name, headline, bio and photo, whether they are shown as team in the community and under which role name, and whether they open every space. It holds no email address; `listCommunityMemberContacts` returns the same rows with one, for those who manage the members. An invited person is listed without their profile, with the name of their invite. Filters: `search`, `team`, `notInSpace` and `excluding`. Sorted by `sort`, by display name when absent, and paged.',
      params: CommunityIdParam,
      querystring: CommunityMembersQuery,
      response: { 200: CommunityMembersPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return queries.listCommunityMembers(req.params.communityId, req.query, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/communities/:communityId/members/contacts',
    schema: {
      operationId: 'listCommunityMemberContacts',
      tags,
      summary: 'List the members of a community with their email addresses',
      description:
        "Requires `communities:moderate` on the community; 403 without it. 404 when the caller is not a member of the community, as for a community that does not exist. The rows, filters, order and paging of `listCommunityMembers`, with each person's `email`, and `search` matches the email too. The email of an invited person is the one on the organization's own invite.",
      params: CommunityIdParam,
      querystring: CommunityMembersQuery,
      response: { 200: CommunityMemberContactsPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return queries.listCommunityMemberContacts(req.params.communityId, req.query, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/communities/:communityId/members/:orgUserId',
    schema: {
      operationId: 'getCommunityMember',
      tags,
      summary: 'Get one member of a community',
      description:
        'For a member of the community, as `listCommunityMembers`. The row `listCommunityMembers` returns for this person. 404 when the caller is not a member of the community, as for a community that does not exist, and when the person is not a member of it.',
      params: CommunityMemberParam,
      response: { 200: CommunityMemberDetail, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return queries.getCommunityMember(req.params.communityId, req.params.orgUserId, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/spaces/:spaceId/members',
    schema: {
      operationId: 'listSpaceMembers',
      tags,
      summary: 'List the members, requests and invitations of a space',
      description:
        'For a caller who can open the space; anyone else gets 404, as for a space that does not exist. `communities:moderate` counts only for a member of the community. Each row is one placement with its status, source and dates, and the person joined in: name, display name, headline, bio, photo, and whether they are shown as team and under which role name. A member with `communities:moderate` sees every placement, removed ones included; any other caller sees `active` placements only. It holds no email address; `listSpaceMemberContacts` returns the same rows with one, for those who manage the members. Placements of a person who no longer holds an active grant to the community are left out while `active`. People who open every space of the community are not listed. `counts` gives the placements per status among those the caller may see and `search` matches, whatever `status` is. Filters: `status` and `search`. Sorted by `sort`, oldest placement first when absent, and paged.',
      params: SpaceIdParam,
      querystring: SpaceMembersQuery,
      response: { 200: SpaceMembersPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return queries.listSpaceMembers(req.params.spaceId, req.query, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/spaces/:spaceId/members/contacts',
    schema: {
      operationId: 'listSpaceMemberContacts',
      tags,
      summary: 'List the members, requests and invitations of a space with their email addresses',
      description:
        "Requires `communities:moderate` on the organization or on a community; 403 without it. 404 when the caller does not hold it on the community of the space or is not a member of that community, as for a space that does not exist. The rows, filters, order, paging and `counts` of `listSpaceMembers`, with each person's `email`, and `search` matches the email too. The email of an invited person is the one on the organization's own invite.",
      params: SpaceIdParam,
      querystring: SpaceMembersQuery,
      response: { 200: SpaceMemberContactsPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return queries.listSpaceMemberContacts(req.params.spaceId, req.query, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/spaces/:spaceId/members',
    schema: {
      operationId: 'addSpaceMember',
      tags,
      summary: 'Add a person to a space',
      description:
        'Requires `communities:moderate` on the community of the space, held by a member of it; 403 otherwise. Places a member of the community straight into the space as an `active` member, with no request or invitation, and emits `entitlement.space_member.created`. Returns the new placement as the member list shows it. 403 when the person opens every space or is not a member of the community. 404 when there is no such space, or it is a `by_invite` space the caller cannot open. 409 when the space is open to all members, the person already has a place in it, or the space is full.',
      params: SpaceIdParam,
      body: OrgUserBody,
      response: { 201: SpaceMember, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const { spaceId } = req.params;
      await container.entitlements.addSpaceMember(spaceId, req.body.orgUserId, actor);
      return reply.code(201).send(await queries.getSpaceMember(spaceId, req.body.orgUserId, actor));
    },
  });

  r.route({
    method: 'POST',
    url: '/api/spaces/:spaceId/invites',
    schema: {
      operationId: 'inviteSpaceMember',
      tags,
      summary: 'Invite a person into a space',
      description:
        'Requires `communities:moderate` on the community of the space, held by a member of it; 403 otherwise. Makes an `invited` placement for a member of the community in a `by_invite` space and emits `entitlement.space_member.created`; the person becomes a member when they accept. Returns the new placement as the member list shows it. 403 when the person opens every space or is not a member of the community. 404 when there is no such space, or it is a `by_invite` space the caller cannot open. 409 when the space is not `by_invite` or the person already has a place in it.',
      params: SpaceIdParam,
      body: OrgUserBody,
      response: { 201: SpaceMember, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const { spaceId } = req.params;
      await container.entitlements.invite(spaceId, req.body.orgUserId, actor);
      return reply.code(201).send(await queries.getSpaceMember(spaceId, req.body.orgUserId, actor));
    },
  });

  r.route({
    method: 'POST',
    url: '/api/spaces/:spaceId/members/:orgUserId/approve',
    schema: {
      operationId: 'approveSpaceRequest',
      tags,
      summary: "Approve a person's request to join a space",
      description:
        "Requires `communities:moderate` on the community, held by a member of it; 403 otherwise. Changes the person's `requested` placement to `active` and emits `entitlement.space_member.updated`. Returns the placement as the member list shows it. 403 when the person opens every space or is no longer a member of the community. 404 when there is no such space, it is a `by_invite` space the caller cannot open, or the person has no open request. 409 when the space is not `by_request`, the person is already a member, or the space is full.",
      params: SpaceMemberParam,
      response: { 200: SpaceMember, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      const { spaceId, orgUserId } = req.params;
      await container.entitlements.approve(spaceId, orgUserId, actor);
      return queries.getSpaceMember(spaceId, orgUserId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/spaces/:spaceId/members/:orgUserId/decline',
    schema: {
      operationId: 'declineSpaceRequest',
      tags,
      summary: "Decline a person's request to join a space",
      description:
        "Requires `communities:moderate` on the community, held by a member of it; 403 otherwise. Deletes the person's `requested` placement and emits `entitlement.space_member.deleted`; the person can ask again. Returns nothing. 404 when there is no such space, it is a `by_invite` space the caller cannot open, or the person has no open request. 409 when the person is already a member.",
      params: SpaceMemberParam,
      response: { 204: z.void(), ...refusals(403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await container.entitlements.decline(req.params.spaceId, req.params.orgUserId, actor);
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'POST',
    url: '/api/spaces/:spaceId/members/:orgUserId/remove',
    schema: {
      operationId: 'removeSpaceMember',
      tags,
      summary: 'Remove a person from a space',
      description:
        "Requires `communities:moderate` on the community, held by a member of it; 403 otherwise. Changes the person's placement to `revoked`, whether it was a membership, a request or an invitation, and emits `entitlement.space_member.updated`. Their access to the community stays. Returns the placement as the member list shows it. 404 when there is no such space, it is a `by_invite` space the caller cannot open, or the person has no placement in it. 409 when the space is open to all members or the placement is already revoked.",
      params: SpaceMemberParam,
      response: { 200: SpaceMember, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      const { spaceId, orgUserId } = req.params;
      await container.entitlements.remove(spaceId, orgUserId, actor);
      return queries.getSpaceMember(spaceId, orgUserId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/spaces/:spaceId/requests',
    schema: {
      operationId: 'requestSpaceMembership',
      tags,
      summary: 'Ask to join a space',
      description:
        'For a member of the community who does not open every space; 403 for anyone else. Makes a `requested` placement for the caller in a `by_request` space, for a moderator to approve or decline, and emits `entitlement.space_member.created`. Returns the new placement as the member list shows it. 404 when there is no such space, or it is a `by_invite` space the caller is not invited to. 409 when the space is not `by_request` or the caller already has a place in it.',
      params: SpaceIdParam,
      response: { 201: SpaceMember, ...refusals(403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const { spaceId } = req.params;
      await container.entitlements.requestJoin(spaceId, actor);
      return reply.code(201).send(await queries.getSpaceMember(spaceId, actor.id, actor));
    },
  });

  r.route({
    method: 'POST',
    url: '/api/spaces/:spaceId/accept',
    schema: {
      operationId: 'acceptSpaceInvite',
      tags,
      summary: 'Accept your invitation to a space',
      description:
        "For a member of the community who does not open every space; 403 for anyone else. Changes the caller's `invited` placement to `active` and emits `entitlement.space_member.updated`. Returns the placement as the member list shows it. 404 when there is no such space, or it is a `by_invite` space the caller has no placement in. 409 when the space is not `by_invite`, the caller has no open invitation or is already a member, or the space is full.",
      params: SpaceIdParam,
      response: { 200: SpaceMember, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      const { spaceId } = req.params;
      await container.entitlements.accept(spaceId, actor);
      return queries.getSpaceMember(spaceId, actor.id, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/spaces/:spaceId/refuse',
    schema: {
      operationId: 'refuseSpaceInvite',
      tags,
      summary: 'Refuse your invitation to a space',
      description:
        "For a member of the community who does not open every space; 403 for anyone else. Deletes the caller's `invited` placement and emits `entitlement.space_member.deleted`. Returns nothing. 404 when there is no such space, or it is a `by_invite` space the caller has no placement in. 409 when the caller has no open invitation or is already a member.",
      params: SpaceIdParam,
      response: { 204: z.void(), ...refusals(403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await container.entitlements.refuse(req.params.spaceId, actor);
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'POST',
    url: '/api/spaces/:spaceId/departure',
    schema: {
      operationId: 'leaveSpace',
      tags,
      summary: 'Leave a space',
      description:
        "For a member of the community who does not open every space; 403 for anyone else. Deletes the caller's `active` placement and emits `entitlement.space_member.deleted`. Their access to the community stays. Returns nothing. 404 when there is no such space, or it is a `by_invite` space the caller has no placement in. 409 when the caller is not a member of the space.",
      params: SpaceIdParam,
      response: { 204: z.void(), ...refusals(403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await container.entitlements.leave(req.params.spaceId, actor);
      return reply.code(204).send();
    },
  });
}
