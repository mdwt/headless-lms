// HTTP routes for per-course analytics (reporting).
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  CourseAnalytics,
  CourseIdParam,
  CourseIdPathParam,
  CourseLearnersPage,
  CourseLearnersQuery,
  CourseSummary,
  EnrollmentSeries,
  EnrollmentSeriesQuery,
  refusals,
} from '../schemas/index.js';
import type { Container } from '../../app/container.js';
import { resolveActor } from '../scope.js';

export async function courseAnalyticsRoutes(
  app: FastifyInstance,
  container: Container,
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.route({
    method: 'GET',
    url: '/api/courses/:id/analytics',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getCourseAnalytics',
      tags: ['Reporting'],
      summary: 'Completion and engagement stats for a course',
      description:
        'Requires `progress:read` on the course. How many learners started and completed it, their average progress and each activity. The learners per grant status are on getCourseSummary.',
      params: CourseIdParam,
      response: { 200: CourseAnalytics, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return container.reporting.admin.courseAnalytics(req.params.id, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/courses/:id/analytics/enrollments',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getCourseEnrollmentSeries',
      tags: ['Reporting'],
      summary: 'Enrollments granted per day for a course over a trailing window',
      description: 'Requires `progress:read`.',
      params: CourseIdParam,
      querystring: EnrollmentSeriesQuery,
      response: { 200: EnrollmentSeries, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return container.reporting.admin.courseEnrollments(req.params.id, req.query.days, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/courses/:courseId/learners',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listCourseLearners',
      tags: ['Reporting'],
      summary: "List a course's learners with their access and progress",
      description: `Requires \`people:read\`, \`access:read\`, and \`courses:read\` and \`progress:read\` on the course. Everyone with a grant that opens the course, directly or through a bundle, active or not, each with that grant and their progress. Paged, searched by name or email, filtered by grant status and sorted by name, email, grant date, last activity or progress. The learners per grant status are on getCourseSummary. 400 for an unknown sort.`,
      params: CourseIdPathParam,
      querystring: CourseLearnersQuery,
      response: { 200: CourseLearnersPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return container.reporting.admin.courseLearners(req.params.courseId, req.query, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/courses/:courseId/summary',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getCourseSummary',
      tags: ['Reporting'],
      summary: "A course's learners per grant status and comments per status",
      description: `Requires \`progress:read\` or \`courses:moderate\` on the course. \`learners\` counts the learners per grant status, as listCourseLearners filters them, and needs \`progress:read\`. \`comments\` counts the course's comments per status, as listComments filters them, and needs \`courses:moderate\`. A part the caller cannot read is null.`,
      params: CourseIdPathParam,
      response: { 200: CourseSummary, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return container.reporting.admin.courseSummary(req.params.courseId, actor);
    },
  });
}
