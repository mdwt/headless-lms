import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Container } from '../../../app/container.js';
import { resolveActor } from '../../scope.js';
import { SetMute, SpaceIdParam, refusals } from '../../schemas/index.js';

export async function memberCommunityRoutes(
  app: FastifyInstance,
  container: Container,
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const tags = ['Communities'];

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
