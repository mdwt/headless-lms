import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  CourseProgress,
  MemberCourseIdParam,
  MemberProgressSummary,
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
      summary: 'Report usage on an activity',
      description:
        "For a member who can open the course: with `courses:read` on it, or through an active grant while the course is published. Stores each report's position for its asset (or for the activity when no asset is named) and records the caller as having opened the activity. The activity is completed the first time a report says `completed: true`, unless the activity sets a completion rule other than `manual`, which no report completes; once every published activity of its module, or of the course, is completed, that module or the course is completed too. A request holds at most 100 reports, and `asset` at most 128 characters. A report with an `asset` and the numbers `seconds`, `furthest` and `watched` is a video's and raises the video playback events, for at most 100 videos an activity and for figures of at most 31536000 seconds, a year; beyond those its position is stored and nothing is raised. Returns `completed` or `in-progress`. 400 when the body is invalid. 403 when you have not accepted your invitation to the organization. 404 when the organization has no such activity, the activity is not published, or you cannot open its course.",
      body: ReportProgress,
      response: { 200: ProgressStatus, ...refusals(400, 403, 404) },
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
        "The caller's own progress in a course they can see. A caller who holds `courses:read` on the course sees it whatever its status, an unpublished course included; anyone else sees it only while it is published and an active grant opens it to them, through a grant to the course or to a bundle that holds it. Returns the course's published activities, how many the caller completed, the percentage, when they started, were last active and completed the course, and `activities`: one entry per published activity in course order, with its module, its status (`not-started`, `in-progress` or `completed`), its dates and the position the player last reported. Unpublished activities are left out of every figure. There is no filter and no sort. 401 when the session is for another organization than the one this domain serves. 403 when you have not accepted your invitation to the organization. 404 when the organization has no course with that id, and when the caller cannot see it.",
      params: MemberCourseIdParam,
      response: { 200: CourseProgress, ...refusals(403, 404) },
    },
    handler: async (req) =>
      container.queries.progress.getCourseProgress(
        req.params.courseId,
        await resolveActor(container, req),
      ),
  });

  r.route({
    method: 'GET',
    url: '/api/member/progress/summary',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getMemberProgressSummary',
      tags: ['Progress'],
      summary: 'Your course totals by progress',
      description:
        "The caller's own totals over the published courses an active grant opens to them, through a grant to the course or to a bundle that holds it; each course counts once. `total` is those courses, `notStarted` the ones where the caller opened no published activity, `inProgress` the ones they opened a published activity of and whose progress is below 100 percent, and `completed` the ones whose progress is 100 percent. The last three add up to `total`, and each matches the `total` of the course list filtered by that `progress` state. Unpublished activities are left out of every figure. 401 when the session is for another organization than the one this domain serves. 403 when you have not accepted your invitation to the organization.",
      response: { 200: MemberProgressSummary, ...refusals(403) },
    },
    handler: async (req) =>
      container.queries.progress.getMemberProgressSummary(await resolveActor(container, req)),
  });
}
