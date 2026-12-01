import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  CourseProgress,
  MemberCourseIdParam,
  ProgressStatus,
  ReportProgress,
  refusals,
} from '../../schemas/index.js';
import type { Container } from '../../../app/container.js';
import { resolveActor } from '../../scope.js';

export async function memberProgressRoutes(
  app: FastifyInstance,
  container: Container,
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.route({
    method: 'POST',
    url: '/api/member/progress',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'reportProgress',
      tags: ['Progress'],
      summary: 'Report usage on an activity; the progress service decides completion',
      description:
        'For a member who can open the course, through a grant or `courses:read` on it. Reports facts, never a decision: the service decides whether the activity is complete. 404 when the activity is not published, or you cannot open its course.',
      body: ReportProgress,
      response: { 200: ProgressStatus, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      const record = await container.progress.report(
        { activityId: req.body.activity, reports: req.body.reports },
        actor,
      );
      return { status: record.completedAt ? ('completed' as const) : ('in-progress' as const) };
    },
  });

  r.route({
    method: 'GET',
    url: '/api/member/courses/:courseId/progress',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getCourseProgress',
      tags: ['Progress'],
      summary: 'Your progress in one course',
      description:
        "The caller's own progress in a course they can see. A caller who holds `courses:read` on the course sees it whatever its status, an unpublished course included; anyone else sees it only while it is published and an active grant opens it to them, through a grant to the course or to a bundle that holds it. Returns the course's published activities, how many the caller completed, the percentage, when they started, were last active and completed the course, and `activities`: one entry per published activity in course order, with its module, its status (`not-started`, `in-progress` or `completed`), its dates and the position the player last reported. Unpublished activities are left out of every figure. There is no filter and no sort. 403 when the session is for another organization than the one this domain serves. 404 when the organization has no course with that id, and when the caller cannot see it.",
      params: MemberCourseIdParam,
      response: { 200: CourseProgress, ...refusals(403, 404) },
    },
    handler: async (req) =>
      container.queries.progress.getCourseProgress(
        req.params.courseId,
        await resolveActor(container, req),
      ),
  });
}
