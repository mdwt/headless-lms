// HTTP routes for the courses context. Request + response are validated against
// the shared contract schemas by the Zod type provider, and @fastify/swagger
// reads the same schemas to build the OpenAPI spec the SDK is generated from.
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  CourseDetail,
  CourseIdParam,
  ContentPage,
  ContentQuery,
  CoursesPage,
  CoursesQuery,
  CreateCourse,
  UpdateCourse,
  refusals,
} from '../schemas/index.js';
import { z } from 'zod';
import type { Container } from '../../app/container.js';
import { resolveActor } from '../scope.js';

const NOT_ACTIVE = '403 for a person who has not accepted their invite to the organization.';

export async function coursesRoutes(app: FastifyInstance, container: Container): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const courses = container.content;
  const queries = container.queries.content;

  r.route({
    method: 'GET',
    url: '/api/content',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listContent',
      tags: ['Content'],
      summary: 'List content of every type',
      description: `Courses, downloads, communities and events in one list, each with its id, type, title and status. Courses, downloads and events are listed only to a caller who may read the type: \`courses:read\`, \`downloads:read\`, \`events:read\`; a caller who holds the permission on single items only gets those items. Communities are listed as \`listCommunities\` lists them: the communities the caller is a member of, through an active grant that opens the published community or \`communities:read\` on it, so every member gets the communities they belong to. Filters: \`search\` keeps titles that contain the text, \`type\` keeps the named types, \`ids\` keeps the named items. Sorted by title ignoring case; \`-title\` reverses it. 403 when \`type\` names a course, download or event type the caller may not read.`,
      querystring: ContentQuery,
      response: { 200: ContentPage, ...refusals(403) },
    },
    handler: async (req) => queries.listContent(req.query, await resolveActor(container, req)),
  });

  r.route({
    method: 'GET',
    url: '/api/courses',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listCourses',
      tags: ['Content'],
      summary: 'List courses',
      description: `For any member of the organization. Returns the courses the caller can see: every course they hold \`courses:read\` on, drafts included, and every published course an active grant opens to them, directly or through a bundle. A caller who can see none gets an empty page. Each course carries its cover URL, its number of lessons (published activities) and, when an active grant to it is held by the caller, the caller's own progress. Filters: \`search\` (title or category contains the text), \`status\`, \`category\`, \`granted\` to keep or leave out the courses a grant opens, \`permitted\` to keep or leave out the courses the caller holds \`courses:read\` on, and \`progress\` (\`not_started\`, \`in_progress\`, \`completed\`) to keep the courses a grant opens in that state of the caller's progress. Sort keys: \`title\`, \`slug\`, \`status\`, \`category\`, \`createdAt\`, \`updatedAt\`, \`progress\` and \`lastActivityAt\` (the caller's percent and last activity, courses without one last), each with \`-\` in front for descending; \`-createdAt\` when absent. ${NOT_ACTIVE}`,
      querystring: CoursesQuery,
      response: { 200: CoursesPage, ...refusals(403) },
    },
    handler: async (req) => queries.listCourses(req.query, await resolveActor(container, req)),
  });

  r.route({
    method: 'GET',
    url: '/api/courses/:courseId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getCourse',
      tags: ['Content'],
      summary: 'Get a course',
      description: `For a caller who holds \`courses:read\` on the course, or holds an active grant that opens it while it is published. Returns the course with its settings, cover URL, number of lessons and, when an active grant to it is held by the caller, the caller's own progress. 404 when the course does not exist or the caller cannot see it. ${NOT_ACTIVE}`,
      params: CourseIdParam,
      response: { 200: CourseDetail, ...refusals(403, 404) },
    },
    handler: async (req) =>
      queries.getCourse(req.params.courseId, await resolveActor(container, req)),
  });

  r.route({
    method: 'POST',
    url: '/api/courses',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'createCourse',
      tags: ['Content'],
      summary: 'Create a course',
      description: `Requires \`courses:write\` on the org (403 otherwise). Creates a draft course with default settings and no modules, and emits \`content.course.created\`. Returns the course as \`getCourse\` reads it. 409 when a course with the same slug, made from the title, exists.`,
      body: CreateCourse,
      response: { 201: CourseDetail, ...refusals(403, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const course = await courses.createCourse(req.body, actor);
      return reply.code(201).send(await queries.getCourse(course.id, actor));
    },
  });

  r.route({
    method: 'PATCH',
    url: '/api/courses/:courseId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'updateCourse',
      tags: ['Content'],
      summary: 'Update a course',
      description: `Requires \`courses:write\` on the course (403 otherwise). Changes only the fields sent; \`settings\` is merged into the current settings. \`status\` publishes or unpublishes the course, which makes its cover public or private again. Emits \`content.course.updated\`. Returns the course as \`getCourse\` reads it. \`thumbnailAssetId\` must be a ready library image (409 otherwise); a file the course does not already use must be uploaded for it, or the caller needs \`media:read\` (403 otherwise). 404 when the course does not exist.`,
      params: CourseIdParam,
      body: UpdateCourse,
      response: { 200: CourseDetail, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await courses.updateCourse(req.params.courseId, req.body, actor);
      return queries.getCourse(req.params.courseId, actor);
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/courses/:courseId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'deleteCourse',
      tags: ['Content'],
      summary: 'Delete a course',
      description: `Requires \`courses:delete\` on the course (403 otherwise). Deletes the course with its modules, activities and the grants made to it, and removes it from every bundle and space link. Its library files are kept. Emits \`content.course.deleted\`. 404 when the course does not exist.`,
      params: CourseIdParam,
      response: { 204: z.void(), ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await courses.deleteCourse(req.params.courseId, actor);
      return reply.code(204).send();
    },
  });
}
