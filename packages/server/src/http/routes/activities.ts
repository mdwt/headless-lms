import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  ActivityDetail,
  ActivityList,
  ActivityPathParam,
  CourseIdPathParam,
  CreateModule,
  ModuleList,
  MoveActivity,
  ModulePathParam,
  ReorderInput,
  SaveActivity,
  UpdateActivity,
  UpdateModule,
  refusals,
} from '../schemas/index.js';
import type { Container } from '../../app/container.js';
import { resolveActor } from '../scope.js';

const SEES_COURSE =
  'For a caller who holds `courses:read` on the course, or holds an active grant that opens it while it is published.';
const NO_COURSE = '404 when the course does not exist or the caller cannot see it.';
const NOT_ACTIVE = '403 for a person who has not accepted their invite to the organization.';
const TREE = "Returns the course's modules with their activities, as `listModules` reads them.";
const FILES =
  'Each file in `assetIds` must be a ready library file, or a library video that is still `processing` (409 otherwise); a file the course does not already use must be uploaded for the course, or the caller needs `media:read` (403 otherwise).';

export async function activitiesRoutes(app: FastifyInstance, container: Container): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const content = container.content;
  const queries = container.queries.content;
  const tags = ['Content'];

  r.route({
    method: 'GET',
    url: '/api/courses/:courseId/modules',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listModules',
      tags,
      summary: "List a course's modules with their activities",
      description: `${SEES_COURSE} Returns the modules in order, each with its activities in order: id, position, title, content format and whether it is published. A caller without \`courses:read\` on the course gets the published activities only. Not paged, filtered or sorted. ${NO_COURSE} ${NOT_ACTIVE}`,
      params: CourseIdPathParam,
      response: { 200: ModuleList, ...refusals(403, 404) },
    },
    handler: async (req) =>
      queries.listModules(req.params.courseId, await resolveActor(container, req)),
  });

  r.route({
    method: 'GET',
    url: '/api/courses/:courseId/activities',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listActivities',
      tags,
      summary: "List a course's activities",
      description: `${SEES_COURSE} Returns every activity with its whole settings and the files it uses, each ready file with a signed link and \`delivery\`, which says whether the link is the file itself (\`file\`) or the HLS manifest of a video (\`hls\`), ordered by module and then by position in the module. A video that is still \`processing\` or has \`failed\` is listed with that \`status\` and no link; once it is \`ready\` it is listed with its link, without another save. A \`ready\` video whose link could not be signed is left out. A caller without \`courses:read\` on the course gets the published activities only. Not paged or filtered. ${NO_COURSE} ${NOT_ACTIVE}`,
      params: CourseIdPathParam,
      response: { 200: ActivityList, ...refusals(403, 404) },
    },
    handler: async (req) =>
      queries.listActivities(req.params.courseId, await resolveActor(container, req)),
  });

  r.route({
    method: 'GET',
    url: '/api/activities/:activityId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getActivity',
      tags,
      summary: 'Get one activity',
      description: `For a caller who holds \`courses:read\` on the activity's course, or holds an active grant that opens the course while it is published. Returns the activity with its course and module ids, its whole settings and the files it uses, in order, each ready one with a signed link and \`delivery\`, which says whether the link is the file itself (\`file\`) or the HLS manifest of a video (\`hls\`). A video that is still \`processing\` or has \`failed\` is listed with that \`status\` and no link; once it is \`ready\` it is listed with its link, without another save. A \`ready\` video whose link could not be signed is left out. 404 when the activity does not exist, the caller cannot see its course, or it is a draft and the caller does not hold \`courses:read\` on the course. ${NOT_ACTIVE}`,
      params: ActivityPathParam,
      response: { 200: ActivityDetail, ...refusals(403, 404) },
    },
    handler: async (req) =>
      queries.getActivity(req.params.activityId, await resolveActor(container, req)),
  });

  r.route({
    method: 'POST',
    url: '/api/courses/:courseId/modules',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'createModule',
      tags,
      summary: 'Add a module',
      description: `Requires \`courses:write\` on the course (403 otherwise). Adds an empty module after the last one and emits \`content.course.module.created\`. ${TREE} 404 when the course does not exist.`,
      params: CourseIdPathParam,
      body: CreateModule,
      response: { 200: ModuleList, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await content.createModule(req.params.courseId, req.body.title, actor);
      return queries.listModules(req.params.courseId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/courses/:courseId/modules/reorder',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'reorderModules',
      tags,
      summary: "Reorder a course's modules",
      description: `Requires \`courses:write\` on the course (403 otherwise). Puts the modules in the order sent; ids that are not modules of the course are ignored. Emits \`content.course.modules.reordered\`. ${TREE} 404 when the course does not exist.`,
      params: CourseIdPathParam,
      body: ReorderInput,
      response: { 200: ModuleList, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await content.reorderModules(req.params.courseId, req.body.orderedIds, actor);
      return queries.listModules(req.params.courseId, actor);
    },
  });

  r.route({
    method: 'PATCH',
    url: '/api/modules/:moduleId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'updateModule',
      tags,
      summary: 'Rename a module',
      description: `Requires \`courses:write\` on the module's course (403 otherwise). Changes the module's title and emits \`content.course.module.updated\`. ${TREE} 404 when the module does not exist.`,
      params: ModulePathParam,
      body: UpdateModule,
      response: { 200: ModuleList, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      const module = await content.updateModule(req.params.moduleId, req.body.title, actor);
      return queries.listModules(module.courseId, actor);
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/modules/:moduleId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'deleteModule',
      tags,
      summary: 'Delete a module',
      description: `Requires \`courses:write\` on the module's course (403 otherwise). Deletes the module with its activities; the library files they used are kept. Emits \`content.course.module.deleted\`. ${TREE} 404 when the module does not exist.`,
      params: ModulePathParam,
      response: { 200: ModuleList, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      const module = await content.deleteModule(req.params.moduleId, actor);
      return queries.listModules(module.courseId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/modules/:moduleId/activities/reorder',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'reorderActivities',
      tags,
      summary: 'Reorder the activities in a module',
      description: `Requires \`courses:write\` on the module's course (403 otherwise). Puts the module's activities in the order sent and emits \`content.course.activities.reordered\`. ${TREE} Send every activity id of the module once (409 otherwise). 404 when the module does not exist.`,
      params: ModulePathParam,
      body: ReorderInput,
      response: { 200: ModuleList, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      const module = await content.reorderActivities(
        req.params.moduleId,
        req.body.orderedIds,
        actor,
      );
      return queries.listModules(module.courseId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/activities/:activityId/move',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'moveActivity',
      tags,
      summary: 'Move an activity to another module',
      description: `Requires \`courses:write\` on the activity's course (403 otherwise). Puts the activity in the module sent at the position sent and numbers the activities of the module it left and of the module it joined again without gaps. The activity keeps its id, its settings, its files, its comments and learners' progress. The module may be the activity's own, which reorders it. Emits \`content.course.activities.reordered\` for each module changed. ${TREE} 404 when the activity or the module does not exist; 409 when the module is in another course.`,
      params: ActivityPathParam,
      body: MoveActivity,
      response: { 200: ModuleList, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      const activity = await content.moveActivity(req.params.activityId, req.body, actor);
      return queries.listModules(activity.courseId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/modules/:moduleId/activities',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'createActivity',
      tags,
      summary: 'Add an activity',
      description: `Requires \`courses:write\` on the module's course (403 otherwise). Adds an activity after the last one of the module, with the settings sent and the library files it uses. Emits \`content.course.activity.created\`, and \`content.course.activity.published\` when the course is published and the activity is not a draft. ${TREE} ${FILES} 404 when the module does not exist.`,
      params: ModulePathParam,
      body: SaveActivity,
      response: { 200: ModuleList, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      const activity = await content.createActivity(req.params.moduleId, req.body, actor);
      return queries.listModules(activity.courseId, actor);
    },
  });

  r.route({
    method: 'PATCH',
    url: '/api/activities/:activityId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'updateActivity',
      tags,
      summary: 'Update an activity',
      description: `Requires \`courses:write\` on the activity's course (403 otherwise). Sets each settings key sent and keeps the others, so publishing (\`settings: { published: true }\`) or saving the content does not touch the rest; when \`assetIds\` is sent, it replaces the library files the activity uses. Emits \`content.course.activity.updated\`, and \`content.course.activity.published\` when the course is published and the activity stops being a draft. ${TREE} ${FILES} 404 when the activity does not exist.`,
      params: ActivityPathParam,
      body: UpdateActivity,
      response: { 200: ModuleList, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      const activity = await content.updateActivity(req.params.activityId, req.body, actor);
      return queries.listModules(activity.courseId, actor);
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/activities/:activityId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'deleteActivity',
      tags,
      summary: 'Delete an activity',
      description: `Requires \`courses:write\` on the activity's course (403 otherwise). Deletes the activity; the library files it used are kept. Emits \`content.course.activity.deleted\`. ${TREE} 404 when the activity does not exist.`,
      params: ActivityPathParam,
      response: { 200: ModuleList, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      const activity = await content.deleteActivity(req.params.activityId, actor);
      return queries.listModules(activity.courseId, actor);
    },
  });
}
