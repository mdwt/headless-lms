import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Container } from '../../app/container.js';
import { resolveActor } from '../scope.js';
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
        'For a member of the community; anyone else gets 404, as for a community that does not exist, a holder of `communities:moderate` who is not a member included. A member is a person an active grant opens the published community to, directly or through a bundle, or who holds `communities:read` on it. Each row is one person with their name, display name, headline, bio and photo, whether they are shown as team in the community and under which role name, and whether they open every space. `email` is filled for a caller who holds `people:read` and null for everyone else. An invited person is listed without their profile. Filters: `search`, `team`, `notInSpace` and `excluding`. Sorted by `sort`, by display name when absent, and paged.',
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
    url: '/api/communities/:communityId/spaces/:spaceId/members',
    schema: {
      operationId: 'listCommunitySpaceMembers',
      tags,
      summary: 'List the members, requests and invitations of a space',
      description:
        'For a caller who can open the space; anyone else gets 404, as for a space the community does not have. `communities:moderate` counts only for a member of the community. Each row is one placement with its status, source and dates, and the person joined in: name, display name, headline, bio, photo, and whether they are shown as team and under which role name. A member with `communities:moderate` sees every placement, removed ones included; any other caller sees `active` placements only. `email` is filled for a caller who holds `people:read` and null for everyone else. People who open every space of the community are not listed. `counts` gives the placements per status among those the caller may see and `search` matches, whatever `status` is. Filters: `status` and `search`. Sorted by `sort`, oldest placement first when absent, and paged.',
      params: CommunitySpaceParam,
      querystring: SpaceMembersQuery,
      response: { 200: SpaceMembersPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return queries.listSpaceMembers(req.params.communityId, req.params.spaceId, req.query, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/communities/:communityId/spaces/:spaceId/members',
    schema: {
      operationId: 'addCommunitySpaceMember',
      tags,
      summary: 'Add a person to a space',
      description:
        'Requires `communities:moderate` on the community, held by a member of it; 403 otherwise. Places a member of the community straight into the space as an `active` member, with no request or invitation, and emits `entitlement.space_member.created`. Returns the new placement as the member list shows it. 403 when the person opens every space or is not a member of the community. 404 when the community has no such space. 409 when the space is open to all members, the person already has a place in it, or the space is full.',
      params: CommunitySpaceParam,
      body: OrgUserBody,
      response: { 201: SpaceMember, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const { communityId, spaceId } = req.params;
      await container.entitlements.addSpaceMember(communityId, spaceId, req.body.orgUserId, actor);
      return reply
        .code(201)
        .send(await queries.getSpaceMember(communityId, spaceId, req.body.orgUserId, actor));
    },
  });

  r.route({
    method: 'POST',
    url: '/api/communities/:communityId/spaces/:spaceId/invites',
    schema: {
      operationId: 'inviteCommunitySpaceMember',
      tags,
      summary: 'Invite a person into a space',
      description:
        'Requires `communities:moderate` on the community, held by a member of it; 403 otherwise. Makes an `invited` placement for a member of the community in a `by_invite` space and emits `entitlement.space_member.created`; the person becomes a member when they accept. Returns the new placement as the member list shows it. 403 when the person opens every space or is not a member of the community. 404 when the community has no such space. 409 when the space is not `by_invite` or the person already has a place in it.',
      params: CommunitySpaceParam,
      body: OrgUserBody,
      response: { 201: SpaceMember, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const { communityId, spaceId } = req.params;
      await container.entitlements.invite(communityId, spaceId, req.body.orgUserId, actor);
      return reply
        .code(201)
        .send(await queries.getSpaceMember(communityId, spaceId, req.body.orgUserId, actor));
    },
  });

  r.route({
    method: 'POST',
    url: '/api/communities/:communityId/spaces/:spaceId/members/:orgUserId/approve',
    schema: {
      operationId: 'approveCommunitySpaceRequest',
      tags,
      summary: "Approve a person's request to join a space",
      description:
        "Requires `communities:moderate` on the community, held by a member of it; 403 otherwise. Changes the person's `requested` placement to `active` and emits `entitlement.space_member.updated`. Returns the placement as the member list shows it. 403 when the person opens every space or is no longer a member of the community. 404 when the community has no such space or the person has no open request. 409 when the space is not `by_request`, the person is already a member, or the space is full.",
      params: SpaceMemberParam,
      response: { 200: SpaceMember, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      const { communityId, spaceId, orgUserId } = req.params;
      await container.entitlements.approve(communityId, spaceId, orgUserId, actor);
      return queries.getSpaceMember(communityId, spaceId, orgUserId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/communities/:communityId/spaces/:spaceId/members/:orgUserId/decline',
    schema: {
      operationId: 'declineCommunitySpaceRequest',
      tags,
      summary: "Decline a person's request to join a space",
      description:
        "Requires `communities:moderate` on the community, held by a member of it; 403 otherwise. Deletes the person's `requested` placement and emits `entitlement.space_member.deleted`; the person can ask again. Returns nothing. 404 when the community has no such space or the person has no open request. 409 when the person is already a member.",
      params: SpaceMemberParam,
      response: { 204: z.void(), ...refusals(403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await container.entitlements.decline(
        req.params.communityId,
        req.params.spaceId,
        req.params.orgUserId,
        actor,
      );
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'POST',
    url: '/api/communities/:communityId/spaces/:spaceId/members/:orgUserId/remove',
    schema: {
      operationId: 'removeCommunitySpaceMember',
      tags,
      summary: 'Remove a person from a space',
      description:
        "Requires `communities:moderate` on the community, held by a member of it; 403 otherwise. Changes the person's placement to `revoked`, whether it was a membership, a request or an invitation, and emits `entitlement.space_member.updated`. Their access to the community stays. Returns the placement as the member list shows it. 404 when the community has no such space or the person has no placement in it. 409 when the space is open to all members or the placement is already revoked.",
      params: SpaceMemberParam,
      response: { 200: SpaceMember, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      const { communityId, spaceId, orgUserId } = req.params;
      await container.entitlements.remove(communityId, spaceId, orgUserId, actor);
      return queries.getSpaceMember(communityId, spaceId, orgUserId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/communities/:communityId/spaces/:spaceId/requests',
    schema: {
      operationId: 'requestSpaceMembership',
      tags,
      summary: 'Ask to join a space',
      description:
        'For a member of the community who does not open every space; 403 for anyone else. Makes a `requested` placement for the caller in a `by_request` space, for a moderator to approve or decline, and emits `entitlement.space_member.created`. Returns the new placement as the member list shows it. 404 when the community has no such space, or it is a `by_invite` space the caller is not invited to. 409 when the space is not `by_request` or the caller already has a place in it.',
      params: CommunitySpaceParam,
      response: { 201: SpaceMember, ...refusals(403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const { communityId, spaceId } = req.params;
      await container.entitlements.requestJoin(communityId, spaceId, actor);
      return reply
        .code(201)
        .send(await queries.getSpaceMember(communityId, spaceId, actor.id, actor));
    },
  });

  r.route({
    method: 'POST',
    url: '/api/communities/:communityId/spaces/:spaceId/accept',
    schema: {
      operationId: 'acceptSpaceInvite',
      tags,
      summary: 'Accept your invitation to a space',
      description:
        "For a member of the community who does not open every space; 403 for anyone else. Changes the caller's `invited` placement to `active` and emits `entitlement.space_member.updated`. Returns the placement as the member list shows it. 404 when the community has no such space, or it is a `by_invite` space the caller has no placement in. 409 when the space is not `by_invite`, the caller has no open invitation or is already a member, or the space is full.",
      params: CommunitySpaceParam,
      response: { 200: SpaceMember, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      const { communityId, spaceId } = req.params;
      await container.entitlements.accept(communityId, spaceId, actor);
      return queries.getSpaceMember(communityId, spaceId, actor.id, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/communities/:communityId/spaces/:spaceId/refuse',
    schema: {
      operationId: 'refuseSpaceInvite',
      tags,
      summary: 'Refuse your invitation to a space',
      description:
        "For a member of the community who does not open every space; 403 for anyone else. Deletes the caller's `invited` placement and emits `entitlement.space_member.deleted`. Returns nothing. 404 when the community has no such space, or it is a `by_invite` space the caller has no placement in. 409 when the caller has no open invitation or is already a member.",
      params: CommunitySpaceParam,
      response: { 204: z.void(), ...refusals(403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await container.entitlements.refuse(req.params.communityId, req.params.spaceId, actor);
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'POST',
    url: '/api/communities/:communityId/spaces/:spaceId/departure',
    schema: {
      operationId: 'leaveSpace',
      tags,
      summary: 'Leave a space',
      description:
        "For a member of the community who does not open every space; 403 for anyone else. Deletes the caller's `active` placement and emits `entitlement.space_member.deleted`. Their access to the community stays. Returns nothing. 404 when the community has no such space, or it is a `by_invite` space the caller has no placement in. 409 when the caller is not a member of the space.",
      params: CommunitySpaceParam,
      response: { 204: z.void(), ...refusals(403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await container.entitlements.leave(req.params.communityId, req.params.spaceId, actor);
      return reply.code(204).send();
    },
  });
}
