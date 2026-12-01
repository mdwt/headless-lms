// HTTP routes for course and learner analytics (reporting).
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  CourseAnalytics,
  CourseIdParam,
  CourseIdPathParam,
  CourseLearnersPage,
  CourseLearnersQuery,
  StudentAnalytics,
  StudentIdParam,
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
      description: 'Requires `progress:read`.',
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
    url: '/api/courses/:courseId/learners',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listCourseLearners',
      tags: ['Reporting'],
      summary: "List a course's learners with their access and progress",
      description:
        "Requires `progress:read` on the course or the org; 403 without it. Names, emails and photos are shown to every caller who passes, and an invited person shows only the email of the organization's invite. Returns a page with one row per person a grant opens the course to, whether the grant is to the course or to a bundle that holds it now, and whether it is active, expired or revoked. Each row has the person, the grant shown for them (its status, source and dates; of several grants the active one before an expired one, an expired one before a revoked one) and their progress in the course: published activities, how many they completed, the percentage, their last activity and when they completed the course. `counts` has the number of learners per grant status among those `search` matches, whatever `status` is. Filters: `search` (name or email) and `status`. Sort keys, each with `-` for descending: `name`, `grantedAt`, `lastActivityAt` and `progress`; `name` when absent. 400 when a parameter is invalid. 404 when the organization has no course with that id.",
      params: CourseIdPathParam,
      querystring: CourseLearnersQuery,
      response: { 200: CourseLearnersPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) =>
      container.queries.entitlements.listCourseLearners(
        req.params.courseId,
        req.query,
        await resolveActor(container, req),
      ),
  });

  r.route({
    method: 'GET',
    url: '/api/students/:id/analytics',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getStudentAnalytics',
      tags: ['Reporting'],
      summary: "A person's progress across courses",
      description: `Requires \`people:read\`. Per-course progress and completion.`,
      params: StudentIdParam,
      response: { 200: StudentAnalytics, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return container.reporting.admin.studentAnalytics(req.params.id, actor);
    },
  });
}
