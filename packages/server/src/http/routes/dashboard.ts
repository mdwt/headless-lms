// HTTP routes for the dashboard (overview) context.
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { Overview, refusals } from '../schemas/index.js';
import type { Container } from '../../app/container.js';
import { resolveActor } from '../scope.js';

export async function dashboardRoutes(app: FastifyInstance, container: Container): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.route({
    method: 'GET',
    url: '/api/overview',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getOverview',
      tags: ['Reporting'],
      summary: "The organization's overview figures",
      description:
        'Requires `analytics:read` on the organization; 403 without it. Returns five counts over the whole organization: published courses, draft courses, people an active grant opens at least one content item to, active grants that expire within the next 14 days, and published events that have not ended. There is no filter and no sort.',
      response: { 200: Overview, ...refusals(403) },
    },
    handler: async (req) =>
      container.queries.reporting.getOverview(await resolveActor(container, req)),
  });
}
