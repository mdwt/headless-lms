import { describe, expect, it } from 'vitest';
import {
  callTool,
  listTools,
  runCase,
  toolContext,
  fakeContainer,
  OWNER,
  toolSpecs,
  type ToolCase,
} from '../test-support.js';
import { peopleTools } from './people.js';

const NOW = new Date('2026-11-11T10:00:00.000Z');
const ENTITLEMENT = {
  orgId: 'org_1',
  id: 'ent_1',
  orgUserId: 'ou_9',
  bundleId: null,
  contentId: 'crs_1',
  status: 'active',
  source: 'manual',
  grantedAt: NOW,
  expiresAt: null,
  revokedAt: null,
  createdAt: NOW,
  updatedAt: NOW,
};
const GRANT = {
  ...ENTITLEMENT,
  status: 'expired',
  expiresAt: NOW,
  firstName: 'James',
  lastName: 'Park',
  email: 'james@acme.test',
  image: null,
  target: { type: 'course', id: 'crs_1', title: 'Spanish Basics' },
};
const LEARNER = {
  id: 'ou_9',
  firstName: 'James',
  lastName: 'Park',
  email: 'james@acme.test',
  image: null,
  contentId: 'crs_1',
  bundleId: null,
  status: 'active',
  source: 'manual',
  grantedAt: NOW,
  expiresAt: null,
  revokedAt: null,
  totalActivities: 4,
  completedActivities: 1,
  progress: 25,
  lastActivityAt: null,
  completedAt: null,
};
const OVERVIEW = {
  publishedCourses: 3,
  draftCourses: 1,
  peopleWithAccess: 12,
  grantsExpiringSoon: 2,
  upcomingEvents: 4,
};
const COURSE_ANALYTICS = {
  courseId: 'crs_1',
  enrolled: 4,
  started: 3,
  completed: 1,
  avgProgress: 42,
  activities: [
    {
      activityId: 'act_1',
      title: 'Greetings',
      moduleId: 'mod_1',
      moduleTitle: 'Week 1',
      started: 3,
      completed: 2,
    },
  ],
};
const PERSON_PROGRESS = {
  orgUserId: 'ou_9',
  enrolled: 1,
  started: 1,
  completed: 0,
  avgProgress: 25,
  courses: [
    {
      courseId: 'crs_1',
      title: 'Spanish Basics',
      totalActivities: 4,
      completedActivities: 1,
      progress: 25,
      startedAt: NOW,
      lastActivityAt: NOW,
      completedAt: null,
    },
  ],
};
const SERIES = [
  { date: '2026-11-10', count: 0 },
  { date: '2026-11-11', count: 2 },
];

const cases: ToolCase[] = [
  {
    tool: 'list_entitlements',
    args: { orgUserId: 'ou_9', bundleId: 'bnd_1', sort: '-contentTitle' },
    service: 'queries.entitlements.listEntitlements',
    expected: [
      { page: 1, pageSize: 20, orgUserId: 'ou_9', bundleId: 'bnd_1', sort: '-contentTitle' },
      OWNER,
    ],
    returns: { rows: [GRANT], total: 1, page: 1, pageSize: 20 },
  },
  {
    tool: 'grant_entitlement',
    args: { orgUserId: 'ou_9', contentId: 'crs_1', expiresAt: '2026-12-31T00:00:00.000Z' },
    service: 'entitlements.grant',
    expected: [
      { orgUserId: 'ou_9', contentId: 'crs_1', expiresAt: new Date('2026-12-31T00:00:00.000Z') },
      OWNER,
    ],
    returns: ENTITLEMENT,
    reads: {
      service: 'queries.entitlements.getEntitlement',
      expected: ['ent_1', OWNER],
      returns: GRANT,
    },
  },
  {
    tool: 'revoke_entitlement',
    args: { orgUserId: 'ou_9', bundleId: 'bnd_1' },
    service: 'entitlements.revoke',
    expected: [{ orgUserId: 'ou_9', bundleId: 'bnd_1' }, OWNER],
    returns: { ...ENTITLEMENT, status: 'revoked', revokedAt: NOW },
    reads: {
      service: 'queries.entitlements.getEntitlement',
      expected: ['ent_1', OWNER],
      returns: { ...GRANT, status: 'revoked', revokedAt: NOW },
    },
  },
  {
    tool: 'get_overview',
    args: {},
    service: 'queries.reporting.getOverview',
    expected: [OWNER],
    returns: OVERVIEW,
  },
  {
    tool: 'list_enrollment_series',
    args: { days: 7 },
    service: 'queries.entitlements.listEnrollmentSeries',
    expected: [{ days: 7 }, OWNER],
    returns: SERIES,
    shown: { series: SERIES },
  },
  {
    tool: 'list_enrollment_series',
    args: { contentId: 'crs_1' },
    service: 'queries.entitlements.listEnrollmentSeries',
    expected: [{ days: 30, contentId: 'crs_1' }, OWNER],
    returns: SERIES,
    shown: { series: SERIES },
  },
  {
    tool: 'get_course_analytics',
    args: { courseId: 'crs_1' },
    service: 'queries.progress.getCourseAnalytics',
    expected: ['crs_1', OWNER],
    returns: COURSE_ANALYTICS,
  },
  {
    tool: 'list_course_learners',
    args: { courseId: 'crs_1', search: 'ja', status: 'active' },
    service: 'queries.entitlements.listCourseLearners',
    expected: ['crs_1', { page: 1, pageSize: 20, search: 'ja', status: 'active' }, OWNER],
    returns: {
      rows: [LEARNER],
      total: 1,
      page: 1,
      pageSize: 20,
      counts: { active: 1, expired: 0, revoked: 0 },
    },
  },
  {
    tool: 'get_person_progress',
    args: { orgUserId: 'ou_9' },
    service: 'queries.progress.getPersonProgress',
    expected: ['ou_9', OWNER],
    returns: PERSON_PROGRESS,
  },
];

describe('student, access and analytics tools', () => {
  it('declare their operation and hints', () => {
    expect(toolSpecs(peopleTools)).toEqual([
      ['list_entitlements', 'read', true, false],
      ['grant_entitlement', 'write', false, false],
      ['revoke_entitlement', 'destructive', false, false],
      ['get_overview', 'read', true, false],
      ['list_enrollment_series', 'read', true, false],
      ['get_course_analytics', 'read', true, false],
      ['list_course_learners', 'read', true, false],
      ['get_person_progress', 'read', true, false],
    ]);
  });

  it.each(cases)('$tool calls $service once', (c) => runCase(peopleTools, c));

  it('lists grant_entitlement with expiresAt as a date-time string', async () => {
    const tools = await listTools(toolContext(fakeContainer()), peopleTools);
    const grant = tools.find((tool) => tool.name === 'grant_entitlement');
    expect(JSON.stringify(grant?.inputSchema.properties?.expiresAt)).toContain(
      '"format":"date-time"',
    );
  });

  it('refuses a boolean for a number without calling', async () => {
    for (const [tool, args] of [
      ['list_enrollment_series', { days: true }],
      ['list_course_learners', { courseId: 'crs_1', page: true }],
      ['list_course_learners', { courseId: 'crs_1', pageSize: true }],
    ] as const) {
      const calls: unknown[][] = [];
      const record = async (...args: unknown[]) => {
        calls.push(args);
        return SERIES;
      };
      const ctx = toolContext(
        fakeContainer({
          queries: {
            entitlements: { listEnrollmentSeries: record, listCourseLearners: record },
          },
        }),
      );
      const result = await callTool(tool, args, ctx, peopleTools);
      expect(result.isError, `${tool} ${JSON.stringify(args)}`).toBe(true);
      expect(result.content[0]?.text).toMatch(/^Invalid input/);
      expect(calls).toEqual([]);
    }
  });

  it('lists the number inputs as numbers', async () => {
    const tools = await listTools(toolContext(fakeContainer()), peopleTools);
    const trend = tools.find((tool) => tool.name === 'list_enrollment_series');
    const learners = tools.find((tool) => tool.name === 'list_course_learners');
    expect(trend?.inputSchema.properties?.days).toMatchObject({ type: 'integer' });
    expect(learners?.inputSchema.properties?.page).toMatchObject({ type: 'integer' });
    expect(learners?.inputSchema.properties?.pageSize).toMatchObject({ type: 'integer' });
  });
});
