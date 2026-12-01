// HTTP routes for course and learner analytics (reporting).
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  CourseAnalytics,
  CourseIdParam,
  CourseIdPathParam,
  CourseLearnersPage,
  CourseLearnersQuery,
  EnrollmentSeries,
  EnrollmentSeriesQuery,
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
      description: `Requires \`progress:read\`. Everyone with a grant that opens the course, directly or through a bundle, active or not, each with that grant and their progress. Paged, searched by name or email, filtered by grant status and sorted by name, grant date, last activity or progress, with the count per grant status.`,
      params: CourseIdPathParam,
      querystring: CourseLearnersQuery,
      response: { 200: CourseLearnersPage, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return container.reporting.admin.courseLearners(req.params.courseId, req.query, actor);
    },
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
