import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { eventCalendar } from '@headless-lms/core/content';
import {
  AddEventAsset,
  CreateEvent,
  EventAnalytics,
  EventAttendeesPage,
  EventAttendeesQuery,
  EventAssetParams,
  EventDetail,
  EventIdParam,
  EventsPage,
  EventsQuery,
  RenameEventAsset,
  ReorderEventAssets,
  UpdateEvent,
  refusals,
} from '../schemas/index.js';
import type { Container } from '../../app/container.js';
import { resolveActor } from '../scope.js';

const SEES = `A caller sees an event they hold \`events:read\` on in any status, a published or canceled event an active grant opens to them, and a published \`public\` event.`;
const SHOWN = `Every caller who sees the event gets its \`location\` and \`recording\`.`;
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
      description: `Needs no permission. ${SEES} Every other event is left out. Each row is the event with its cover URL, \`attendeeCount\`, \`placesLeft\`, the first 10 attendees with name and photo, and \`attending\` for the caller; the attached files are on \`getEvent\` only. ${SHOWN} Filters: \`search\` (title contains), \`status\`, \`from\` and \`to\` (the events that overlap the range), \`when\` (\`upcoming\` or \`past\`), \`attending\`, and \`permitted\` (the events the caller holds \`events:read\` on). Sort: \`startsAt\` (default, earliest first) or \`title\`, with \`-\` in front for descending. 400 for a query value outside these.`,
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
      description: `Needs no permission. ${SEES} Returns the event with its cover URL, \`attendeeCount\`, \`placesLeft\`, the first 10 attendees with name and photo, \`attending\` for the caller, and the attached files in order, each with a signed download link. A file that is not ready and a video whose link could not be signed are left out. ${SHOWN} 404 when the event does not exist or the caller does not see it.`,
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
      description: `Needs no permission. ${SEES} Returns an iCalendar file with one VEVENT: the title, the start and end, and the address of the event page when the organization has an app that serves events. The venue and the meeting link are included when the event has them. A canceled event carries \`STATUS:CANCELLED\`. 404 when the event does not exist or the caller does not see it.`,
      params: EventIdParam,
      response: {
        200: {
          description: 'An iCalendar file with one VEVENT',
          content: {
            'text/calendar': { schema: z.string().describe('An iCalendar file with one VEVENT') },
          },
        },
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
      description: `Requires \`events:write\` on the event (403 otherwise). Changes only the fields sent; \`status\` publishes or unpublishes it, and \`settings\` merges into the current settings. \`thumbnailAssetId\` must be a ready library image; null clears it. Emits \`content.event.updated\` with the previous status, type and times; publishing or moving a published event schedules its reminders a day and an hour before the start, and unpublishing cancels them. ${RETURNS} 400 when the body is invalid or the event would end before it starts. 403 also when \`thumbnailAssetId\` names a file that was not uploaded for the event and the caller lacks \`media:read\`. 404 when the event does not exist. 409 \`canceled\` when the event is canceled; 409 \`conflict\` when \`thumbnailAssetId\` is not a ready library image.`,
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
      description: `Requires \`events:write\` on the event (403 otherwise). Attaches the file after the event's other files and emits \`content.event.asset.added\` with the event's files in order. ${RETURNS} 403 also when the file was not uploaded for the event and the caller lacks \`media:read\`. 404 when the event does not exist. 409 when the file is not a ready library file, is already attached, or is a video whose video host has no file to save: upload that video for the event instead.`,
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
      description: `Requires \`events:write\` on the event (403 otherwise). Sets the order of the attached files to the order of \`assetIds\` and emits \`content.event.assets.reordered\`. ${RETURNS} 404 when the event does not exist. 409 when \`assetIds\` is not every attached file exactly once.`,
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
      description: `Requires \`events:write\` on the event (403 otherwise). Sets the name the file shows under in this event; null shows the filename, and \`content.event.asset.renamed\` is emitted. The library file keeps its name. ${RETURNS} 404 when the event does not exist or the file is not attached to it.`,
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
      description: `Requires \`events:write\` on the event (403 otherwise). Takes the file off the event and emits \`content.event.asset.removed\`; the library file itself stays. ${RETURNS} 404 when the event does not exist or the file is not attached to it.`,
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
    method: 'GET',
    url: '/api/events/:eventId/attendees',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listEventAttendees',
      tags: ['Events'],
      summary: "List an event's attendees",
      description:
        "Requires `events:read` on the event or the org; 403 without it. Returns a page of the people who can open the event now, each once: those with an active grant to the event, and those with an active grant to a bundle that holds it. Each row has the person's name, email and photo, `source` and `grantedAt`; an invited person shows only the name and the email of the organization's invite. `source` is read from the grant to the event itself (`self`, `automation`, or `manual` for anything else) and is `bundle` for someone who attends only through a bundle. Sorted by `grantedAt`, oldest first; there is no other sort and no filter. Add an attendee with `POST /api/entitlements` and remove one with `POST /api/entitlements/revoke`. 400 when a parameter is invalid. 404 when the organization has no event with that id.",
      params: EventIdParam,
      querystring: EventAttendeesQuery,
      response: { 200: EventAttendeesPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) =>
      container.queries.entitlements.listEventAttendees(
        req.params.eventId,
        req.query,
        await resolveActor(container, req),
      ),
  });

  r.route({
    method: 'GET',
    url: '/api/events/:eventId/analytics',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getEventAnalytics',
      tags: ['Events'],
      summary: "An event's attendance figures",
      description:
        "Requires `events:read` on the event or the organization; 403 without it. Returns `attendees`, the people who can open the event now through an active grant to it or to a bundle that holds it; `bySource`, those people by how they got their place, as `source` reads on the attendee list; `revoked`, the grants to the event itself that are revoked; and `grantsOverTime`, the active grants to the event itself made before it starts, per UTC day, oldest first, days without a grant left out. The event's capacity is `settings.capacity` on the event and is not repeated here. There is no filter and no sort. 404 when the organization has no event with that id.",
      params: EventIdParam,
      response: { 200: EventAnalytics, ...refusals(403, 404) },
    },
    handler: async (req) =>
      container.queries.entitlements.getEventAnalytics(
        req.params.eventId,
        await resolveActor(container, req),
      ),
  });
}
