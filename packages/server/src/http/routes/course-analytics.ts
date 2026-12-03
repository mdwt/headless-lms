// HTTP routes for course and learner analytics (reporting).
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  CourseAnalytics,
  CourseIdParam,
  CourseIdPathParam,
  CourseLearnersPage,
  CourseLearnersQuery,
  OrgUserIdParam,
  PersonProgress,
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
    url: '/api/courses/:courseId/analytics',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getCourseAnalytics',
      tags: ['Progress'],
      summary: "A course's enrollment, completion and per-activity figures",
      description:
        'Requires `progress:read` on the course or the organization; 403 without it. Returns the figures of one course over the people enrolled in it now: everyone an active grant opens the course to, through a grant to the course or to a bundle that holds it. `enrolled` counts them, `started` those who opened a published activity, `completed` those who completed the course, and `avgProgress` is the mean of their progress percentages. `activities` has one entry per published activity, in course order, with its title, its module and how many enrolled people opened and completed it. Unpublished activities are left out of every figure. There is no filter and no sort. 404 when the organization has no course with that id.',
      params: CourseIdParam,
      response: { 200: CourseAnalytics, ...refusals(403, 404) },
    },
    handler: async (req) =>
      container.queries.progress.getCourseAnalytics(
        req.params.courseId,
        await resolveActor(container, req),
      ),
  });

  r.route({
    method: 'GET',
    url: '/api/courses/:courseId/learners',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listCourseLearners',
      tags: ['Entitlements'],
      summary: "List a course's learners with their access and progress",
      description:
        "Requires `progress:read` on the course or the org; 403 without it. Names, emails and photos are shown to every caller who passes, and an invited person shows only the name and the email of the organization's invite. Returns a page with one row per person a grant opens the course to, whether the grant is to the course or to a bundle that holds it now, and whether it is active, expired or revoked. Each row has the person, the grant shown for them (its status, source and dates; of several grants the active one before an expired one, an expired one before a revoked one) and their progress in the course: published activities, how many they completed, the percentage, their last activity and when they completed the course. `counts` has the number of learners per grant status among those `search` matches, whatever `status` is. Filters: `search` (name or email) and `status`. Sort keys, each with `-` for descending: `name`, `grantedAt`, `lastActivityAt` and `progress`; `name` when absent. 400 when a parameter is invalid. 404 when the organization has no course with that id.",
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
    url: '/api/organizations/people/:orgUserId/progress',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getPersonProgress',
      tags: ['Progress'],
      summary: "A person's progress in each course they hold",
      description:
        "Requires `people:read` on the organization; 403 without it. Returns one row per course an active grant opens to the person, through a grant to the course or to a bundle that holds it, whatever the course's status: the course's id and title, its published activities, how many the person completed, the percentage, and when they started, were last active and completed the course. The rows are sorted by title, then by course id. `enrolled`, `started` and `completed` count those rows, and `avgProgress` is the mean of their percentages, the same figure as `avgProgress` on the person. Courses the person held only through an expired or revoked grant are left out. There is no filter and no paging. 404 when the organization has no person with that id.",
      params: OrgUserIdParam,
      response: { 200: PersonProgress, ...refusals(403, 404) },
    },
    handler: async (req) =>
      container.queries.progress.getPersonProgress(
        req.params.orgUserId,
        await resolveActor(container, req),
      ),
  });
}
