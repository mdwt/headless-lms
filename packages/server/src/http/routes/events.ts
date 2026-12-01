import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AddEventAsset,
  CreateEvent,
  Event,
  EventAnalytics,
  EventAttendeesPage,
  EventAttendeesQuery,
  EventAssetParams,
  EventFile,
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

export async function eventsRoutes(app: FastifyInstance, container: Container): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const content = container.content;

  r.route({
    method: 'GET',
    url: '/api/events',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listEvents',
      tags: ['Events'],
      summary: 'List events',
      description: `Requires \`events:read\`. Every event the caller holds \`events:read\` on, drafts and canceled included. \`from\` and \`to\` keep the events that overlap the range.`,
      querystring: EventsQuery,
      response: { 200: EventsPage, ...refusals(400, 403) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return content.listEvents(req.query, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/events/:eventId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getEvent',
      tags: ['Events'],
      summary: 'Get an event',
      description: 'Requires `events:read`.',
      params: EventIdParam,
      response: { 200: Event, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return content.getEvent(req.params.eventId, actor);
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
      description: `Requires \`events:write\`. The event starts as a draft. 400 when it ends before it starts.`,
      body: CreateEvent,
      response: { 201: Event, ...refusals(400, 403) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const event = await content.createEvent(req.body, actor);
      return reply.code(201).send(event);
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
      description: `Requires \`events:write\`. Changes only the fields sent; \`status\` publishes or unpublishes it. \`thumbnailAssetId\` must be a ready library image (409 \`conflict\` otherwise); null clears it. A file it does not already use must be uploaded for it, or the caller needs \`media:read\` (403 otherwise). 409 \`canceled\` when the event is canceled.`,
      params: EventIdParam,
      body: UpdateEvent,
      response: { 200: Event, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return content.updateEvent(req.params.eventId, req.body, actor);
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
      description: `Requires \`events:write\`. Canceling is final. 409 \`canceled\` when it is already canceled.`,
      params: EventIdParam,
      response: { 200: Event, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return content.cancelEvent(req.params.eventId, actor);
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
      description: `Requires \`events:delete\`. Its attendees lose it; its library files survive.`,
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
    method: 'GET',
    url: '/api/events/:eventId/assets',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listEventAssets',
      tags: ['Events'],
      summary: "List an event's files in order",
      description: 'Requires `events:read`.',
      params: EventIdParam,
      response: { 200: z.array(EventFile), ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return content.listEventAssets(req.params.eventId, actor);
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
      description: `Requires \`events:write\`. Added last. 409 when the file is not a ready library file or is already attached. A file not uploaded for the event needs \`media:read\` (403 otherwise). Returns the event's files.`,
      params: EventIdParam,
      body: AddEventAsset,
      response: { 200: z.array(EventFile), ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return content.addEventAsset(req.params.eventId, req.body, actor);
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
      description: `Requires \`events:write\`. Send every attached file id exactly once (409 otherwise). Returns the event's files.`,
      params: EventIdParam,
      body: ReorderEventAssets,
      response: { 200: z.array(EventFile), ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return content.reorderEventAssets(req.params.eventId, req.body.assetIds, actor);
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
      description: `Requires \`events:write\`. Null falls back to the filename. Returns the event's files.`,
      params: EventAssetParams,
      body: RenameEventAsset,
      response: { 200: z.array(EventFile), ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return content.renameEventAsset(
        req.params.eventId,
        req.params.assetId,
        req.body.displayName,
        actor,
      );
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
      description: `Requires \`events:write\`. The library file itself survives. Returns the event's files.`,
      params: EventAssetParams,
      response: { 200: z.array(EventFile), ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return content.removeEventAsset(req.params.eventId, req.params.assetId, actor);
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
        "Requires `events:read` on the event or the org; 403 without it. Returns a page of the people who can open the event now, each once: those with an active grant to the event, and those with an active grant to a bundle that holds it. Each row has the person's name and photo, `source` and `grantedAt`. `source` is read from the grant to the event itself (`self`, `automation`, or `manual` for anything else) and is `bundle` for someone who attends only through a bundle. Sorted by `grantedAt`, oldest first; there is no other sort and no filter. Add an attendee with `POST /api/entitlements` and remove one with `POST /api/entitlements/revoke`. 400 when a parameter is invalid. 404 when the organization has no event with that id.",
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
