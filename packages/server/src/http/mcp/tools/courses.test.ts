import { describe, expect, it } from 'vitest';
import { OWNER, runCase, toolSpecs, type ToolCase } from '../test-support.js';
import { courseTools } from './courses.js';

const NOW = new Date('2026-11-11T10:00:00.000Z');
const COURSE = {
  orgId: 'org_1',
  id: 'crs_1',
  type: 'course',
  title: 'Spanish Basics',
  slug: 'spanish-basics',
  description: '',
  status: 'published',
  category: 'Language',
  thumbnailAssetId: null,
  settings: { transcriptDownloads: false },
  createdAt: NOW,
  updatedAt: NOW,
  thumbnailUrl: null,
  lessonCount: 2,
  progress: {
    percent: 50,
    completedLessons: 1,
    startedLessons: 0,
    completedAt: null,
    lastActivityAt: null,
  },
};
const MODULES = [
  {
    orgId: 'org_1',
    id: 'mod_1',
    courseId: 'crs_1',
    title: 'Week 1',
    seq: 0,
    createdAt: NOW,
    updatedAt: NOW,
    activities: [{ id: 'act_1', seq: 0, title: 'Hello', type: 'plate', published: true }],
  },
];
const getCourse = {
  service: 'queries.content.getCourse',
  expected: ['crs_1', OWNER],
  returns: COURSE,
};
const listModules = {
  service: 'queries.content.listModules',
  expected: ['crs_1', OWNER],
  returns: MODULES,
};
const tree = { modules: MODULES };

const cases: ToolCase[] = [
  {
    tool: 'list_courses',
    args: { page: 2, granted: 'true', sort: '-title' },
    service: 'queries.content.listCourses',
    expected: [{ page: 2, pageSize: 20, granted: true, sort: '-title' }, OWNER],
    returns: { rows: [COURSE], total: 21, page: 2, pageSize: 20 },
  },
  {
    tool: 'list_modules',
    args: { courseId: 'crs_1' },
    service: 'queries.content.listModules',
    expected: ['crs_1', OWNER],
    returns: MODULES,
    shown: tree,
  },
  {
    tool: 'create_course',
    args: { title: 'Intro' },
    service: 'content.createCourse',
    expected: [{ title: 'Intro', description: '', category: '' }, OWNER],
    returns: { id: 'crs_1' },
    reads: getCourse,
  },
  {
    tool: 'update_course',
    args: { courseId: 'crs_1', status: 'published', settings: { transcriptDownloads: true } },
    service: 'content.updateCourse',
    expected: ['crs_1', { status: 'published', settings: { transcriptDownloads: true } }, OWNER],
    returns: undefined,
    reads: getCourse,
  },
  {
    tool: 'create_module',
    args: { courseId: 'crs_1', title: 'Week 1' },
    service: 'content.createModule',
    expected: ['crs_1', 'Week 1', OWNER],
    returns: { id: 'mod_1' },
    reads: listModules,
    shown: tree,
  },
  {
    tool: 'update_module',
    args: { moduleId: 'mod_1', title: 'Week one' },
    service: 'content.updateModule',
    expected: ['mod_1', 'Week one', OWNER],
    returns: { id: 'mod_1', courseId: 'crs_1' },
    reads: listModules,
    shown: tree,
  },
  {
    tool: 'reorder_modules',
    args: { courseId: 'crs_1', orderedIds: ['mod_2', 'mod_1'] },
    service: 'content.reorderModules',
    expected: ['crs_1', ['mod_2', 'mod_1'], OWNER],
    returns: undefined,
    reads: listModules,
    shown: tree,
  },
  {
    tool: 'delete_course',
    args: { courseId: 'crs_1' },
    service: 'content.deleteCourse',
    expected: ['crs_1', OWNER],
    returns: undefined,
  },
  {
    tool: 'delete_module',
    args: { moduleId: 'mod_1' },
    service: 'content.deleteModule',
    expected: ['mod_1', OWNER],
    returns: { id: 'mod_1', courseId: 'crs_1' },
    reads: listModules,
    shown: tree,
  },
];

describe('course tools', () => {
  it('declare their operation and hints', () => {
    expect(toolSpecs(courseTools)).toEqual([
      ['list_courses', 'read', true, false],
      ['list_modules', 'read', true, false],
      ['create_course', 'write', false, false],
      ['update_course', 'write', true, false],
      ['create_module', 'write', false, false],
      ['update_module', 'write', true, false],
      ['reorder_modules', 'write', true, false],
      ['delete_course', 'destructive', true, false],
      ['delete_module', 'destructive', true, false],
    ]);
  });

  it('declare what every tool that returns something returns', () => {
    expect(courseTools.filter((tool) => !tool.output).map((tool) => tool.name)).toEqual([
      'delete_course',
    ]);
  });

  it('refuse a module title longer than 200 characters', () => {
    const input = (name: string) => courseTools.find((tool) => tool.name === name)!.input;
    const title = 'x'.repeat(201);
    expect(input('create_module').safeParse({ courseId: 'crs_1', title }).success).toBe(false);
    expect(
      input('create_module').safeParse({ courseId: 'crs_1', title: 'x'.repeat(200) }).success,
    ).toBe(true);
    expect(input('update_module').safeParse({ moduleId: 'mod_1', title }).success).toBe(false);
  });

  it.each(cases)('$tool calls $service once', (c) => runCase(courseTools, c));
});
