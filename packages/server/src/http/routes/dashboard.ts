// HTTP routes for the dashboard (overview) context.
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  EnrollmentSeries,
  EnrollmentSeriesQuery,
  EntitlementsOverviewPage,
  EntitlementsOverviewQuery,
  OverviewStats,
  refusals,
} from '../schemas/index.js';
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
      summary: 'Back-office overview stats',
      description: 'Requires `analytics:read`.',
      response: { 200: OverviewStats, ...refusals(403) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return container.reporting.admin.overview(actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/overview/enrollments',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getEnrollmentSeries',
      tags: ['Reporting'],
      summary: 'Enrollments granted per day over a trailing window',
      description: 'Requires `analytics:read`.',
      querystring: EnrollmentSeriesQuery,
      response: { 200: EnrollmentSeries, ...refusals(403) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return container.reporting.admin.enrollments(req.query.days, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/overview/entitlements',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listEntitlementsOverview',
      tags: ['Reporting'],
      summary: "List the organization's grants with each holder and what each opens",
      description: `Requires \`access:read\` and \`people:read\`. Each grant carries its holder as \`person\` and what it opens as \`target\`; the target's title is null when the caller cannot read that product or bundle. An invited holder shows only the email of the organization's invite. Searched by holder name or email and target title, filtered by holder, product, bundle, status, source and type, and sorted by grant date, expiry, status, source, holder name or email and title. The grants themselves are on listEntitlements. 400 for an unknown sort.`,
      querystring: EntitlementsOverviewQuery,
      response: { 200: EntitlementsOverviewPage, ...refusals(400, 403) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return container.reporting.admin.entitlements(req.query, actor);
    },
  });
}
