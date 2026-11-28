import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  Activity,
  Course,
  CourseActivityPathParam,
  CourseOutline,
  CourseOutlineQuery,
  MemberCourseIdParam,
  MemberCoursesPage,
  MemberCoursesQuery,
  MemberSummary,
  refusals,
} from '../../schemas/index.js';
import type { Container } from '../../../app/container.js';
import { resolveActor } from '../../scope.js';

export async function memberCoursesRoutes(
  app: FastifyInstance,
  container: Container,
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const member = container.reporting.member;

  r.route({
    method: 'GET',
    url: '/api/member/courses',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listMemberCourses',
      tags: ['Content'],
      summary: 'List the courses you can open',
      description:
        'For a member of the organization. A page of the published courses you hold, directly or through a bundle, each with its published lessons and how many you completed and started.',
      querystring: MemberCoursesQuery,
      response: { 200: MemberCoursesPage, ...refusals(400, 403) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return member.listCourses(req.query, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/member/summary',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getMemberSummary',
      tags: ['Content'],
      summary: 'Get your learning summary',
      description:
        'For a member of the organization. How many of the published courses you hold are not started, in progress and completed, by the same rules as the `progress` filter on your course list, and how many of their published lessons you completed.',
      response: { 200: MemberSummary, ...refusals(403) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return member.summary(actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/member/courses/:courseId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getMemberCourse',
      tags: ['Content'],
      summary: 'Get one course you can open',
      description:
        'For a member of the organization who holds the course, or holds `courses:read` on it (which also opens it unpublished). 404 otherwise.',
      params: MemberCourseIdParam,
      response: { 200: Course, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return member.getCourse(req.params.courseId, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/member/courses/:courseId/outline',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getMemberCourseOutline',
      tags: ['Content'],
      summary: 'Get the outline of a course you can open',
      description:
        "For a member of the organization who holds the course, or holds `courses:read` on it. The course's modules in order, each with its published activities in order. Each activity carries only the settings keys asked for and no file links; settings that are not an object come back as null. Read one activity for its whole settings. 404 otherwise.",
      params: MemberCourseIdParam,
      querystring: CourseOutlineQuery,
      response: { 200: CourseOutline, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return member.getCourseOutline(req.params.courseId, req.query.keys, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/member/courses/:courseId/activities/:activityId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getMemberCourseActivity',
      tags: ['Content'],
      summary: 'Get one activity of a course you can open',
      description:
        'For a member of the organization who holds the course, or holds `courses:read` on it. The published activity with its whole settings and the file links of the files it shows. 404 when the course does not open for you or has no such published activity.',
      params: CourseActivityPathParam,
      response: { 200: Activity, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return member.getCourseActivity(req.params.courseId, req.params.activityId, actor);
    },
  });
}
