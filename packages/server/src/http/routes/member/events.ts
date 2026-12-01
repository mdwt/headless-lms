import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  EventIdParam,
  MemberEvent,
  MemberEventsPage,
  MemberEventsQuery,
  refusals,
} from '../../schemas/index.js';
import type { Container } from '../../../app/container.js';
import { resolveActor } from '../../scope.js';

export async function memberEventsRoutes(
  app: FastifyInstance,
  container: Container,
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const member = container.reporting.member;

  r.route({
    method: 'GET',
    url: '/api/member/events',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listMemberEvents',
      tags: ['Events'],
      summary: 'List the events you can see',
      description:
        'For a member of the organization. The published `public` events, and the published and canceled events you attend; with `events:read`, every published and canceled event it covers. Each as the event read returns it.',
      querystring: MemberEventsQuery,
      response: { 200: MemberEventsPage, ...refusals(400, 403) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return member.listEvents(req.query, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/member/events/:eventId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getMemberEvent',
      tags: ['Events'],
      summary: 'Get an event, with what you can do with it',
      description:
        'With `events:read` on the event or the org: the event in any status. As an attendee, directly or through a bundle: the published or canceled event, with the recording after the end when replay is on. Otherwise a published `public` event without its location, files and recording. 404 for anything else.',
      params: EventIdParam,
      response: { 200: MemberEvent, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return member.getEvent(req.params.eventId, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/member/events/:eventId/calendar',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getEventCalendar',
      tags: ['Events'],
      summary: 'Download an event as a calendar file',
      description:
        'An iCalendar file with the title, the times and the event page. The location and the meeting link are included when the event read returns them. 404 when the event read does.',
      params: EventIdParam,
      response: {
        200: z.string().describe('`text/calendar`, one VEVENT'),
        ...refusals(403, 404),
      },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const body = await member.eventCalendar(req.params.eventId, actor);
      return reply
        .header('content-type', 'text/calendar; charset=utf-8')
        .header('content-disposition', `attachment; filename="${req.params.eventId}.ics"`)
        .send(body);
    },
  });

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
