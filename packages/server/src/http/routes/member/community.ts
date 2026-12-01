import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Container } from '../../../app/container.js';
import { resolveActor } from '../../scope.js';
import {
  CommunityHome,
  CommunityHomeSpace,
  CommunityParam,
  CommunitySpaceParam,
  SetMute,
  SpaceIdParam,
  refusals,
} from '../../schemas/index.js';

export async function memberCommunityRoutes(
  app: FastifyInstance,
  container: Container,
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const tags = ['Communities'];

  r.route({
    method: 'GET',
    url: '/api/member/communities/:communityId/home',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getMemberCommunityHome',
      tags,
      summary: 'The spaces a member can see in a community',
      description:
        "For a member of the community, through a grant or `communities:read` on it. Lists its spaces in order. Spaces the viewer can open come back in full; spaces they can see but not open come back locked, with only their name, count, rule and the viewer's standing. A by-invite space the viewer is not invited to or a member of is left out, unless the viewer opens every space. `viewer` carries the viewer's permissions on the community, whether they open every space, and their team flag and role name. 404 when the viewer is not a member.",
      params: CommunityParam,
      response: { 200: CommunityHome, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return container.reporting.member.communityHome(req.params.communityId, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/member/communities/:communityId/spaces/:spaceId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getMemberSpace',
      tags,
      summary: 'One space as a member sees it',
      description:
        'For a member of the community: the space with its topics, links, settings and where the viewer stands. A space the viewer cannot open comes back locked, without its content. 404 when the viewer is not a member, the space is not in the community, or it is a by-invite space the viewer is not invited to or a member of.',
      params: CommunitySpaceParam,
      response: { 200: CommunityHomeSpace, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return container.reporting.member.communitySpace(
        req.params.communityId,
        req.params.spaceId,
        actor,
      );
    },
  });

  r.route({
    method: 'PUT',
    url: '/api/member/spaces/:spaceId/subscription',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'setSpaceSubscription',
      tags,
      summary: 'Mute a space, or clear your mute',
      description:
        'For anyone who can open the space. `muted` stops its activity notifying you, until `mutedUntil` when given; mentions, actions on you and moderation work still notify. `none` clears the mute.',
      params: SpaceIdParam,
      body: SetMute,
      response: { 204: z.void(), ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await container.subscriptions.setSpace(req.params.spaceId, req.body, actor);
      return reply.code(204).send();
    },
  });
}
