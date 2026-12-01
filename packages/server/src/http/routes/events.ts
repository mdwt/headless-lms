import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { eventCalendar } from '@headless-lms/core/content';
import {
  AddEventAsset,
  AddEventAttendee,
  CreateEvent,
  EventAnalytics,
  EventAttendeesPage,
  EventAssetParams,
  EventAttendeeParams,
  EventDetail,
  EventIdParam,
  EventsPage,
  EventsQuery,
  PageQuery,
  RenameEventAsset,
  ReorderEventAssets,
  UpdateEvent,
  refusals,
} from '../schemas/index.js';
import type { Container } from '../../app/container.js';
import { resolveActor } from '../scope.js';

const SEES = `A caller sees an event they hold \`events:read\` on in any status, a published or canceled event an active grant opens to them, and a published \`public\` event.`;
const WITHHELD = `\`location\` is null and \`files\` is empty for a caller who neither attends nor holds \`events:read\` on the event; \`recording\` is null for them, and for an attendee until the event has ended with \`settings.replay\` on; \`settings.notifications\` is null without \`events:read\`.`;
const RETURNS = `Returns the event as \`getEvent\` does.`;

export async function eventsRoutes(app: FastifyInstance, container: Container): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const content = container.content;
  const queries = container.queries.content;

  r.route({
    method: 'GET',
    url: '/api/events',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listEvents',
      tags: ['Events'],
      summary: 'List events',
      description: `Needs no permission. ${SEES} Every other event is left out. Each row is the event with its cover URL, \`attendeeCount\`, \`placesLeft\`, the first 10 attendees with name and photo, and \`attending\` for the caller; the attached files are on \`getEvent\` only. ${WITHHELD} Filters: \`search\` (title contains), \`status\`, \`from\` and \`to\` (the events that overlap the range), \`when\` (\`upcoming\` or \`past\`) and \`attending\`. Sort: \`startsAt\` (default, earliest first) or \`title\`, with \`-\` in front for descending. 400 for a query value outside these.`,
      querystring: EventsQuery,
      response: { 200: EventsPage, ...refusals(400, 403) },
    },
    handler: async (req) => queries.listEvents(req.query, await resolveActor(container, req)),
  });

  r.route({
    method: 'GET',
    url: '/api/events/:eventId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getEvent',
      tags: ['Events'],
      summary: 'Get an event',
      description: `Needs no permission. ${SEES} Returns the event with its cover URL, \`attendeeCount\`, \`placesLeft\`, the first 10 attendees with name and photo, \`attending\` for the caller, and the attached files in order, each with a signed download link. ${WITHHELD} 404 when the event does not exist or the caller does not see it.`,
      params: EventIdParam,
      response: { 200: EventDetail, ...refusals(403, 404) },
    },
    handler: async (req) =>
      queries.getEvent(req.params.eventId, await resolveActor(container, req)),
  });

  r.route({
    method: 'GET',
    url: '/api/events/:eventId/calendar',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getEventCalendar',
      tags: ['Events'],
      summary: 'Download an event as a calendar file',
      description: `Needs no permission. ${SEES} Returns an iCalendar file with one VEVENT: the title, the start and end, and the address of the event page when the organization has an app that serves events. The venue or the meeting link is included when \`getEvent\` returns \`location\` to the caller. A canceled event carries \`STATUS:CANCELLED\`. 404 when the event does not exist or the caller does not see it.`,
      params: EventIdParam,
      response: {
        200: z.string().describe('`text/calendar`, one VEVENT'),
        ...refusals(403, 404),
      },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const entry = await queries.getEventCalendarEntry(req.params.eventId, actor);
      return reply
        .header('content-type', 'text/calendar; charset=utf-8')
        .header('content-disposition', `attachment; filename="${req.params.eventId}.ics"`)
        .send(eventCalendar(entry, new Date()));
    },
  });

  r.route({
    method: 'POST',
    url: '/api/events',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'createEvent',
      tags: ['Events'],
      summary: 'Create an event',
      description: `Requires \`events:write\` on the org (403 otherwise). Creates the event as a draft with the settings sent; a setting left out takes its default. Emits \`content.event.created\`. ${RETURNS} 400 when the body is invalid or the event ends before it starts.`,
      body: CreateEvent,
      response: { 201: EventDetail, ...refusals(400, 403) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const eventId = await content.createEvent(req.body, actor);
      return reply.code(201).send(await queries.getEvent(eventId, actor));
    },
  });

  r.route({
    method: 'PATCH',
    url: '/api/events/:eventId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'updateEvent',
      tags: ['Events'],
      summary: 'Update an event',
      description: `Requires \`events:write\` on the event (403 otherwise). Changes only the fields sent; \`status\` publishes or unpublishes it, and \`settings\` merges into the current settings. \`thumbnailAssetId\` must be a ready library image; null clears it. Emits \`content.event.updated\` with the previous status, type and times; publishing or moving a published event schedules its reminders a day and an hour before the start, and unpublishing cancels them. ${RETURNS} 400 when the body is invalid or the event would end before it starts. 403 also when \`thumbnailAssetId\` names a file that was not uploaded for the event and the caller lacks \`media:read\`. 404 when the event does not exist. 409 \`canceled\` when the event is canceled; 409 \`conflict\` when \`thumbnailAssetId\` is not a ready library file.`,
      params: EventIdParam,
      body: UpdateEvent,
      response: { 200: EventDetail, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await content.updateEvent(req.params.eventId, req.body, actor);
      return queries.getEvent(req.params.eventId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/events/:eventId/cancel',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'cancelEvent',
      tags: ['Events'],
      summary: 'Cancel an event',
      description: `Requires \`events:write\` on the event (403 otherwise). Sets the status to \`canceled\`, which is final, and cancels its reminders. Emits \`content.event.updated\`, from which its attendees are notified. ${RETURNS} 404 when the event does not exist. 409 \`canceled\` when it is already canceled.`,
      params: EventIdParam,
      response: { 200: EventDetail, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await content.cancelEvent(req.params.eventId, actor);
      return queries.getEvent(req.params.eventId, actor);
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/events/:eventId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'deleteEvent',
      tags: ['Events'],
      summary: 'Delete an event',
      description: `Requires \`events:delete\` on the event (403 otherwise). Deletes the event with its settings and cancels its reminders. Its attendees lose it, links to it from spaces go with it, and the library files it used stay. Emits \`content.event.deleted\`. 404 when the event does not exist.`,
      params: EventIdParam,
      response: { 204: z.void(), ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await content.deleteEvent(req.params.eventId, actor);
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'POST',
    url: '/api/events/:eventId/assets',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'addEventAsset',
      tags: ['Events'],
      summary: 'Attach a file to an event',
      description: `Requires \`events:write\` on the event (403 otherwise). Attaches the file after the event's other files. ${RETURNS} 403 also when the file was not uploaded for the event and the caller lacks \`media:read\`. 404 when the event does not exist. 409 when the file is not a ready library file or is already attached.`,
      params: EventIdParam,
      body: AddEventAsset,
      response: { 200: EventDetail, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await content.addEventAsset(req.params.eventId, req.body, actor);
      return queries.getEvent(req.params.eventId, actor);
    },
  });

  r.route({
    method: 'PUT',
    url: '/api/events/:eventId/assets/order',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'reorderEventAssets',
      tags: ['Events'],
      summary: "Reorder an event's files",
      description: `Requires \`events:write\` on the event (403 otherwise). Sets the order of the attached files to the order of \`assetIds\`. ${RETURNS} 404 when the event does not exist. 409 when \`assetIds\` is not every attached file exactly once.`,
      params: EventIdParam,
      body: ReorderEventAssets,
      response: { 200: EventDetail, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await content.reorderEventAssets(req.params.eventId, req.body.assetIds, actor);
      return queries.getEvent(req.params.eventId, actor);
    },
  });

  r.route({
    method: 'PATCH',
    url: '/api/events/:eventId/assets/:assetId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'renameEventAsset',
      tags: ['Events'],
      summary: "Set a file's display name within an event",
      description: `Requires \`events:write\` on the event (403 otherwise). Sets the name the file shows under in this event; null shows the filename. The library file keeps its name, and a file that is not attached changes nothing. ${RETURNS} 404 when the event does not exist.`,
      params: EventAssetParams,
      body: RenameEventAsset,
      response: { 200: EventDetail, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await content.renameEventAsset(
        req.params.eventId,
        req.params.assetId,
        req.body.displayName,
        actor,
      );
      return queries.getEvent(req.params.eventId, actor);
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/events/:eventId/assets/:assetId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'removeEventAsset',
      tags: ['Events'],
      summary: 'Remove a file from an event',
      description: `Requires \`events:write\` on the event (403 otherwise). Takes the file off the event; the library file itself stays, and a file that is not attached changes nothing. ${RETURNS} 404 when the event does not exist.`,
      params: EventAssetParams,
      response: { 200: EventDetail, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await content.removeEventAsset(req.params.eventId, req.params.assetId, actor);
      return queries.getEvent(req.params.eventId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/events/:eventId/attendees',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'addEventAttendee',
      tags: ['Events'],
      summary: 'Add an attendee to an event',
      description:
        'Requires `access:write`, or `events:write` on the event or the org. Grants the event to the person, with source `manual`. Adding someone who already attends changes nothing. 404 when the event or the person does not exist; 409 `not_published`, `ended` or `full`.',
      params: EventIdParam,
      body: AddEventAttendee,
      response: { 204: z.void(), ...refusals(400, 403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await container.entitlements.grant(
        {
          orgUserId: req.body.orgUserId,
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
    method: 'DELETE',
    url: '/api/events/:eventId/attendees/:orgUserId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'removeEventAttendee',
      tags: ['Events'],
      summary: 'Remove an attendee from an event',
      description:
        "Requires `access:write`, or `events:write` on the event or the org. Revokes the person's direct grant to the event. 404 when they have no direct active grant; someone who attends only through a bundle has none.",
      params: EventAttendeeParams,
      response: { 204: z.void(), ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await container.entitlements.revoke(
        { orgUserId: req.params.orgUserId, contentId: req.params.eventId, contentType: 'event' },
        actor,
      );
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'GET',
    url: '/api/events/:eventId/attendees',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listEventAttendees',
      tags: ['Events'],
      summary: "List an event's attendees",
      description: `Requires \`events:read\`. On the event or the org. The people attending, directly or through a bundle, by grant date. \`source\` is \`bundle\` for someone who attends only through a bundle.`,
      params: EventIdParam,
      querystring: PageQuery,
      response: { 200: EventAttendeesPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return container.reporting.admin.eventAttendees(req.params.eventId, req.query, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/events/:eventId/analytics',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getEventAnalytics',
      tags: ['Events'],
      summary: "An event's attendance figures",
      description: `Requires \`events:read\`. On the event or the org. The attendees now and by source, the capacity, the revoked direct grants, and the current direct grants by grant date before the start.`,
      params: EventIdParam,
      response: { 200: EventAnalytics, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return container.reporting.admin.eventAnalytics(req.params.eventId, actor);
    },
  });
}
