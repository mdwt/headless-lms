import { z } from 'zod';
import {
  CourseDetail,
  CourseIdPathParam,
  CoursesPage,
  CoursesQuery,
  CreateCourse,
  CreateModule,
  ModuleList,
  ModulePathParam,
  ReorderInput,
  UpdateCourse,
  UpdateModule,
} from '../../schemas/index.js';
import { defineTool, type Tool } from '../tool.js';

const ModuleTree = z.object({
  modules: ModuleList.describe('The modules of the course in order, each with its activities.'),
});

export const courseTools: Tool[] = [
  defineTool({
    name: 'list_courses',
    title: 'List courses',
    description:
      'Search and page through the courses the caller can see: the ones they hold courses:read on, drafts included, and the published ones an active grant opens to them. Each course has its status, settings, cover URL, number of lessons and, when a grant to it is held by the caller, their own progress. Filter by search, status, category, granted, permitted (true keeps the courses the caller holds courses:read on) or progress (not_started, in_progress or completed, by their own progress); sort by title, slug, status, category, createdAt, updatedAt, progress or lastActivityAt, with - in front for descending; -createdAt by default.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: CoursesQuery,
    output: CoursesPage,
    call: (input, { container, caller }) =>
      container.queries.content.listCourses(input, caller.actor),
  }),
  defineTool({
    name: 'list_modules',
    title: 'List modules',
    description:
      'The modules of a course in order, each with its activities in order: id, position, title, content format and whether it is published. Draft activities are left out without courses:read on the course.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: CourseIdPathParam,
    output: ModuleTree,
    call: async ({ courseId }, { container, caller }) => ({
      modules: await container.queries.content.listModules(courseId, caller.actor),
    }),
  }),
  defineTool({
    name: 'create_course',
    title: 'Create course',
    description:
      'Create a draft course. Needs courses:write on the org. Publish it with update_course. Returns the course as list_courses shows it.',
    kind: 'write',
    idempotent: false,
    openWorld: false,
    input: CreateCourse,
    output: CourseDetail,
    call: async (input, { container, caller }) => {
      const course = await container.content.createCourse(input, caller.actor);
      return container.queries.content.getCourse(course.id, caller.actor);
    },
  }),
  defineTool({
    name: 'update_course',
    title: 'Update course',
    description:
      'Change a course title, description, category, cover image or settings, or publish and unpublish it with status. Needs courses:write on the course. Fields and settings left out stay as they are. Returns the course as list_courses shows it.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: UpdateCourse.extend(CourseIdPathParam.shape),
    output: CourseDetail,
    call: async ({ courseId, ...patch }, { container, caller }) => {
      await container.content.updateCourse(courseId, patch, caller.actor);
      return container.queries.content.getCourse(courseId, caller.actor);
    },
  }),
  defineTool({
    name: 'create_module',
    title: 'Create module',
    description:
      'Add a module at the end of a course. Needs courses:write on the course. Returns the course modules as list_modules shows them.',
    kind: 'write',
    idempotent: false,
    openWorld: false,
    input: CreateModule.extend(CourseIdPathParam.shape),
    output: ModuleTree,
    call: async ({ courseId, title }, { container, caller }) => {
      await container.content.createModule(courseId, title, caller.actor);
      return { modules: await container.queries.content.listModules(courseId, caller.actor) };
    },
  }),
  defineTool({
    name: 'update_module',
    title: 'Rename module',
    description:
      "Rename a module. Needs courses:write on the module's course. Returns the course modules as list_modules shows them.",
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: UpdateModule.extend(ModulePathParam.shape),
    output: ModuleTree,
    call: async ({ moduleId, title }, { container, caller }) => {
      const module = await container.content.updateModule(moduleId, title, caller.actor);
      return {
        modules: await container.queries.content.listModules(module.courseId, caller.actor),
      };
    },
  }),
  defineTool({
    name: 'reorder_modules',
    title: 'Reorder modules',
    description:
      'Set the module order of a course. Pass every module id of the course in the new order. Needs courses:write on the course. Returns the course modules as list_modules shows them.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: ReorderInput.extend(CourseIdPathParam.shape),
    output: ModuleTree,
    call: async ({ courseId, orderedIds }, { container, caller }) => {
      await container.content.reorderModules(courseId, orderedIds, caller.actor);
      return { modules: await container.queries.content.listModules(courseId, caller.actor) };
    },
  }),
  defineTool({
    name: 'delete_course',
    title: 'Delete course',
    description:
      'Permanently delete a course with its modules and activities. Needs courses:delete on the course.',
    kind: 'destructive',
    idempotent: true,
    openWorld: false,
    input: CourseIdPathParam,
    call: ({ courseId }, { container, caller }) =>
      container.content.deleteCourse(courseId, caller.actor),
  }),
  defineTool({
    name: 'delete_module',
    title: 'Delete module',
    description:
      "Permanently delete a module with its activities. Needs courses:write on the module's course. Returns the remaining modules as list_modules shows them.",
    kind: 'destructive',
    idempotent: true,
    openWorld: false,
    input: ModulePathParam,
    output: ModuleTree,
    call: async ({ moduleId }, { container, caller }) => {
      const module = await container.content.deleteModule(moduleId, caller.actor);
      return {
        modules: await container.queries.content.listModules(module.courseId, caller.actor),
      };
    },
  }),
];
