// HTTP routes for the entitlements context (a student's access grant to a piece of content).
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  EnrollmentSeries,
  EnrollmentSeriesQuery,
  Entitlement,
  EntitlementsPage,
  EntitlementsQuery,
  GrantEntitlement,
  RevokeEntitlement,
  refusals,
} from '../schemas/index.js';
import type { Container } from '../../app/container.js';
import { resolveActor } from '../scope.js';

export async function entitlementsRoutes(
  app: FastifyInstance,
  container: Container,
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const entitlements = container.entitlements;
  const queries = container.queries.entitlements;

  r.route({
    method: 'GET',
    url: '/api/entitlements',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listEntitlements',
      tags: ['Entitlements'],
      summary: 'List grants',
      description:
        "Requires `access:read` and `people:read`, which list every grant of the organization with its holder. Without them, a caller who holds the item's people permission on the item named in `contentId` (`progress:read` on a course, `events:read` on an event, `communities:moderate` on a community, held by a member of it) gets the grants to that item; 404 when the item is not of a type the caller holds that permission for, or is a community the caller is not a member of. Any other caller gets 403. Returns a page of grants, each with its status as it reads now (`active`, `expired` or `revoked`), the holder's name, email and photo, and `target`: the type, id and title of the content item or bundle the grant is to. An invited holder shows only the email of the organization's invite. Filters: `search` (holder name or email, or the target's title), `status`, `source`, `orgUserId`, `contentId` (grants to that item, not to a bundle that holds it), `bundleId`, `type` (grants to a content item of that type) and `expiresBefore` (grants that end at or before that time; grants that never expire are left out). Sort keys, each with `-` for descending: `grantedAt`, `expiresAt`, `status`, `source`, `firstName`, `lastName`, `email` and `contentTitle`; `-grantedAt` when absent. 400 when a parameter is invalid.",
      querystring: EntitlementsQuery,
      response: { 200: EntitlementsPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) => queries.listEntitlements(req.query, await resolveActor(container, req)),
  });

  r.route({
    method: 'GET',
    url: '/api/entitlements/series',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listEnrollmentSeries',
      tags: ['Entitlements'],
      summary: 'Grants made per day over a trailing window',
      description:
        "Without `contentId`: requires `analytics:read`, 403 without it. With `contentId`: requires the item's people permission on it (`progress:read` on a course, `events:read` on an event, `communities:moderate` on a community, held by a member of it), 403 without any of them. Returns one point per calendar day in UTC for the last `days` days, today included, oldest first, days without a grant included with a count of 0. A point counts the organization's grants whose `grantedAt` falls on that day: every grant, to a content item or a bundle, whatever its status now. A grant that was revoked or expired and made active again counts on the day it was made active again, not on the day it was first made. With `contentId`, a point counts only the grants that open that item: grants to the item, and grants to a bundle that holds it now. A person who holds both counts twice. 400 when a parameter is invalid. 404 when the organization has no content item with that id, the item is not of a type the caller holds the people permission for, or it is a community the caller is not a member of.",
      querystring: EnrollmentSeriesQuery,
      response: { 200: EnrollmentSeries, ...refusals(400, 403, 404) },
    },
    handler: async (req) =>
      queries.listEnrollmentSeries(req.query, await resolveActor(container, req)),
  });

  r.route({
    method: 'POST',
    url: '/api/entitlements',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'grantEntitlement',
      tags: ['Entitlements'],
      summary: 'Grant a person access to content or a bundle',
      description:
        "Requires `access:write`; 403 without it. For an event, `events:write` on the event is enough, and a person needs no permission to grant a published event to themselves, which is how a member registers. Name exactly one of `contentId` and `bundleId`. Returns the grant as it is listed by `listEntitlements`, with status 201: its status, the holder's name, email and photo, and its target. The grant is read back as `getEntitlement` reads it: the caller sees it with `access:read` and `people:read`, when it is their own, or with the item's people permission (`progress:read` on a course, `events:read` on an event, `communities:moderate` on a community, held by a member of it); any other caller gets 404 after the grant is made. A bundle grant opens whatever the bundle holds, now and later. Granting again makes a revoked or expired grant active with the new expiry and emits `entitlement.created`. Granting to someone who already holds the grant sets the new expiry and emits `entitlement.updated`, and changes nothing when the expiry is the same. The grant's source is `self` when a person grants to themselves, `automation` when a workflow grants, `manual` otherwise. Registering yourself for an event (`orgUserId` is the caller): the event must be `public`, published and not started, with a place left when it has a capacity; the grant never expires. 403 when the event is `private`. 404 when the event is not published. 409 `already_registered` when the caller already attends, directly or through a bundle, `started` when it has started, `full` when no place is left. Adding someone else to an event: the event must be published and not ended, with a place left when it has a capacity. 409 `not_published`, `ended` or `full` otherwise; adding someone who already holds the grant changes nothing. Every grant to an event counts against its capacity, and a grant to a bundle that holds the event is not checked against it. 400 when the body is invalid. 404 when the content item or the person does not exist.",
      body: GrantEntitlement,
      response: { 201: Entitlement, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const granted = await entitlements.grant(req.body, actor);
      return reply.code(201).send(await queries.getEntitlement(granted.id, actor));
    },
  });

  r.route({
    method: 'POST',
    url: '/api/entitlements/revoke',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'revokeEntitlement',
      tags: ['Entitlements'],
      summary: "Revoke a person's grant to content or a bundle",
      description:
        "Requires `access:write`; 403 without it. For an event, `events:write` on the event is enough, and a person needs no permission to revoke their own grant to an event, which is how a member cancels a registration and frees the place. Name exactly one of `contentId` and `bundleId`. Revokes the person's grant to that item or bundle, sets its `revokedAt` and emits `entitlement.deleted`. Returns the revoked grant as it is listed by `listEntitlements`, read back under the same rules as for granting. Access the person has through another grant stays: revoking a grant to an event leaves a person who also holds a bundle with the event attending. Granting again makes the grant active. 400 when the body is invalid. 404 when the content item does not exist, and when the person has no active grant to that item or bundle.",
      body: RevokeEntitlement,
      response: { 200: Entitlement, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      const revoked = await entitlements.revoke(req.body, actor);
      return queries.getEntitlement(revoked.id, actor);
    },
  });
}
