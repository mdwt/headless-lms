import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { EventIdParam, refusals } from '../../schemas/index.js';
import type { Container } from '../../../app/container.js';
import { resolveActor } from '../../scope.js';

export async function memberEventsRoutes(
  app: FastifyInstance,
  container: Container,
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.route({
    method: 'POST',
    url: '/api/member/events/:eventId/register',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'registerForEvent',
      tags: ['Events'],
      summary: 'Register for an event',
      description:
        'Any active member of the organization registers themselves for a published `public` event that has not started, with source `self`. 403 when the event is `private`; 404 when it does not exist or is not published; 409 `already_registered`, `started` or `full`.',
      params: EventIdParam,
      response: { 204: z.void(), ...refusals(403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await container.entitlements.grant(
        {
          orgUserId: actor.id,
          contentId: req.params.eventId,
          contentType: 'event',
          expiresAt: null,
        },
        actor,
      );
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'POST',
    url: '/api/member/events/:eventId/unregister',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'cancelEventRegistration',
      tags: ['Events'],
      summary: 'Cancel your registration for an event',
      description:
        'Any active member of the organization revokes their own direct grant to the event, which frees the place. 404 when the caller has no direct active grant.',
      params: EventIdParam,
      response: { 204: z.void(), ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await container.entitlements.revoke(
        { orgUserId: actor.id, contentId: req.params.eventId, contentType: 'event' },
        actor,
      );
      return reply.code(204).send();
    },
  });
}
