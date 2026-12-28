import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { actorWith } from '@headless-lms/core/organizations';
import { progressQueryAccess, type ProgressQueries } from '@headless-lms/core/progress';
import { reportingQueryAccess, type ReportingQueries } from '@headless-lms/core/reporting';
import type { Actor } from '@headless-lms/core/shared/actor';
import { NotFoundError } from '@headless-lms/core/shared/errors';
import { guardQueries } from '@headless-lms/core/shared/queries';
import type {
  CommunityAnalytics,
  CourseAnalytics,
  CourseProgress,
  MemberProgressSummary,
  Overview,
  PersonProgress,
} from '@headless-lms/core/types';
import type { Container } from '../../app/container.js';
import { registerAuth } from '../plugins/auth.js';
import { errorHandler } from '../plugins/error-handler.js';
import { mcpEndpoints } from '../../app/mcp-endpoints.js';
import {
  CommunityAnalytics as CommunityAnalyticsSchema,
  CourseAnalytics as CourseAnalyticsSchema,
  CourseProgress as CourseProgressSchema,
  MemberProgressSummary as MemberProgressSummarySchema,
  Overview as OverviewSchema,
  PersonProgress as PersonProgressSchema,
} from '../schemas/index.js';
import { resolvedCaller, resolvesTo } from '../test-caller.js';
import { communitiesRoutes } from './communities.js';
import { courseAnalyticsRoutes } from './course-analytics.js';
import { dashboardRoutes } from './dashboard.js';
import { memberProgressRoutes } from './member/progress.js';

const ORG = { id: 'org_1', name: 'Acme', slug: 'acme', externalId: 'org_1' };
const orgUser = { id: 'ou_sarah', orgId: ORG.id, status: 'active' };
const SCOPE = { orgId: ORG.id, viewerId: orgUser.id };
const who = { id: orgUser.id, orgId: ORG.id };
const STAFF = actorWith({
  ...who,
  org: ['people:read', 'analytics:read', 'progress:read', 'communities:moderate'],
});
const MEMBER = actorWith(who);
const STARTED = new Date('2026-10-01T09:00:00.000Z');
const ACTIVE = new Date('2026-10-04T09:00:00.000Z');
let actor: Actor = STAFF;
const SESSION = {
  user: { id: 'usr_1', email: 'a@b.c' },
  session: { activeOrganizationId: ORG.id },
};
let session: typeof SESSION | null = SESSION;

const COURSE_PROGRESS: CourseProgress = {
  courseId: 'crs_1',
  totalActivities: 3,
  completedActivities: 1,
  progress: 33,
  startedAt: STARTED,
  lastActivityAt: ACTIVE,
  completedAt: null,
  activities: [
    {
      activityId: 'act_1',
      moduleId: 'mod_1',
      status: 'completed',
      startedAt: STARTED,
      completedAt: ACTIVE,
      position: { self: { page: 3 } },
    },
    {
      activityId: 'act_2',
      moduleId: 'mod_1',
      status: 'in-progress',
      startedAt: ACTIVE,
      completedAt: null,
      position: { ast_1: { seconds: 612 } },
    },
    {
      activityId: 'act_3',
      moduleId: 'mod_2',
      status: 'not-started',
      startedAt: null,
      completedAt: null,
      position: null,
    },
  ],
};
const SUMMARY: MemberProgressSummary = {
  total: 6,
  notStarted: 1,
  inProgress: 2,
  completed: 3,
};
const PERSON_PROGRESS: PersonProgress = {
  orgUserId: 'ou_james',
  enrolled: 2,
  started: 1,
  completed: 0,
  avgProgress: 17,
  courses: [
    {
      courseId: 'crs_1',
      title: 'Spanish Basics',
      totalActivities: 3,
      completedActivities: 1,
      progress: 33,
      startedAt: STARTED,
      lastActivityAt: ACTIVE,
      completedAt: null,
    },
    {
      courseId: 'crs_2',
      title: 'Verbs',
      totalActivities: 0,
      completedActivities: 0,
      progress: 0,
      startedAt: null,
      lastActivityAt: null,
      completedAt: null,
    },
  ],
};
const COURSE_ANALYTICS: CourseAnalytics = {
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
const OVERVIEW: Overview = {
  publishedCourses: 3,
  draftCourses: 1,
  peopleWithAccess: 12,
  grantsExpiringSoon: 2,
  upcomingEvents: 4,
};
const COMMUNITY_ANALYTICS: CommunityAnalytics = {
  communityId: 'cmy_1',
  memberCount: 20,
  activeMembers: 7,
  messagesSent: 140,
  flagsRaised: 3,
  flagsResolved: 2,
  lapsedGrantHolders: 4,
  renewedGrantHolders: 1,
};

const calls: unknown[][] = [];

function found<T>(what: string, id: string, known: string, value: T): T {
  if (id !== known) {
    throw new NotFoundError(what, id);
  }
  return value;
}

const progress: ProgressQueries = {
  getCourseProgress: async (courseId, scope) => {
    calls.push(['getCourseProgress', courseId, scope]);
    return found('Course', courseId, 'crs_1', COURSE_PROGRESS);
  },
  getMemberProgressSummary: async (scope) => {
    calls.push(['getMemberProgressSummary', scope]);
    return SUMMARY;
  },
  getPersonProgress: async (orgUserId, scope) => {
    calls.push(['getPersonProgress', orgUserId, scope]);
    return found('Person', orgUserId, 'ou_james', PERSON_PROGRESS);
  },
  getCourseAnalytics: async (courseId, scope) => {
    calls.push(['getCourseAnalytics', courseId, scope]);
    return found('Course', courseId, 'crs_1', COURSE_ANALYTICS);
  },
};

const reporting: ReportingQueries = {
  getOverview: async (scope) => {
    calls.push(['getOverview', scope]);
    return OVERVIEW;
  },
  getCommunityAnalytics: async (communityId, scope) => {
    calls.push(['getCommunityAnalytics', communityId, scope]);
    return found('Community', communityId, 'cmy_1', COMMUNITY_ANALYTICS);
  },
};

const container = {
  mcp: mcpEndpoints({
    authBaseURL: 'https://lms.example.com',
    adminAppUrl: 'https://admin.example.com',
  }),
  auth: {
    verify: async () => session,
  },
  organizations: {
    getByExternalId: async () => ORG,
    getById: async () => ORG,
    getOrgUser: async () => orgUser,
    actorFor: async () => actor,
    ...resolvesTo(() => resolvedCaller(ORG, { id: 'usr_1' }, orgUser, actor)),
  },
  queries: {
    progress: guardQueries<ProgressQueries>(progress, progressQueryAccess),
    reporting: guardQueries<ReportingQueries>(reporting, reportingQueryAccess),
  },
  identity: { getUserByExternalId: async () => ({ id: 'usr_1' }) },
  requestContext: { set: () => {} },
  progress: {
    report: async (...args: unknown[]) => {
      calls.push(['report', ...args]);
      return { completedAt: null };
    },
  },
  content: {},
} as unknown as Container;

let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  registerAuth(app, container);
  await memberProgressRoutes(app, container);
  await courseAnalyticsRoutes(app, container);
  await dashboardRoutes(app, container);
  app.register(async (instance) => {
    instance.addHook('onRequest', instance.requireOrgSession);
    await communitiesRoutes(instance, container);
  });
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  actor = STAFF;
  session = SESSION;
  calls.length = 0;
});

const get = (url: string) => app.inject({ method: 'GET', url });

describe("the caller's own course progress route", () => {
  it('returns the progress in the shape the schema declares, to a caller who holds nothing', async () => {
    actor = MEMBER;
    const res = await get('/api/member/courses/crs_1/progress');

    expect(res.statusCode).toBe(200);
    expect(CourseProgressSchema.parse(res.json())).toEqual(COURSE_PROGRESS);
    expect(res.json().activities[1]).toEqual({
      activityId: 'act_2',
      moduleId: 'mod_1',
      status: 'in-progress',
      startedAt: ACTIVE.toISOString(),
      completedAt: null,
      position: { ast_1: { seconds: 612 } },
    });
    expect(calls).toEqual([['getCourseProgress', 'crs_1', { ...SCOPE, readsCourse: false }]]);
  });

  it('tells the query when the caller holds courses:read on the course', async () => {
    actor = actorWith({ ...who, content: { crs_1: ['courses:read'] } });
    await get('/api/member/courses/crs_1/progress');

    expect(calls).toEqual([['getCourseProgress', 'crs_1', { ...SCOPE, readsCourse: true }]]);
  });

  it('answers 404 for a course the query does not show', async () => {
    actor = MEMBER;
    const res = await get('/api/member/courses/crs_9/progress');

    expect(res.statusCode).toBe(404);
  });
});

describe("the caller's own progress summary route", () => {
  it('returns the totals in the shape the schema declares, to a caller who holds nothing', async () => {
    actor = MEMBER;
    const res = await get('/api/member/progress/summary');

    expect(res.statusCode).toBe(200);
    expect(MemberProgressSummarySchema.parse(res.json())).toEqual(SUMMARY);
    expect(calls).toEqual([['getMemberProgressSummary', SCOPE]]);
  });

  it('answers 401 without a session', async () => {
    session = null;
    const res = await get('/api/member/progress/summary');

    expect(res.statusCode).toBe(401);
    expect(calls).toEqual([]);
  });
});

describe('the usage report route', () => {
  const report = (reports: unknown[]) =>
    app.inject({
      method: 'POST',
      url: '/api/member/progress',
      payload: { activity: 'act_1', reports },
    });
  const items = (count: number, asset: string) =>
    Array.from({ length: count }, () => ({ asset, seconds: 10 }));

  it('takes 100 reports whose asset is 128 characters', async () => {
    const reports = items(100, 'a'.repeat(128));

    const res = await report(reports);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'in-progress' });
    expect(calls).toEqual([['report', { activityId: 'act_1', reports }, actor]]);
  });

  it('answers 400 for more than 100 reports and for an asset over 128 characters', async () => {
    expect((await report(items(101, 'ast_1'))).statusCode).toBe(400);
    expect((await report(items(1, 'a'.repeat(129)))).statusCode).toBe(400);
    expect(calls).toEqual([]);
  });
});

describe("a person's progress route", () => {
  it('returns the totals and one row per course, in the shape the schema declares', async () => {
    const res = await get('/api/organizations/people/ou_james/progress');

    expect(res.statusCode).toBe(200);
    expect(PersonProgressSchema.parse(res.json())).toEqual(PERSON_PROGRESS);
    expect(res.json().courses[0]).toMatchObject({
      courseId: 'crs_1',
      progress: 33,
      startedAt: STARTED.toISOString(),
      completedAt: null,
    });
    expect(calls).toEqual([['getPersonProgress', 'ou_james', SCOPE]]);
  });

  it('answers 403 without people:read and 404 for a person who does not exist', async () => {
    const missing = await get('/api/organizations/people/ou_9/progress');
    actor = actorWith({ ...who, content: { crs_1: ['progress:read'] } });
    const refused = await get('/api/organizations/people/ou_james/progress');

    expect(missing.statusCode).toBe(404);
    expect(refused.statusCode).toBe(403);
    expect(calls).toHaveLength(1);
  });
});

describe('course analytics route', () => {
  it('returns the figures of a course to a progress:read holder on it', async () => {
    actor = actorWith({ ...who, content: { crs_1: ['progress:read'] } });
    const own = await get('/api/courses/crs_1/analytics');
    const other = await get('/api/courses/crs_2/analytics');

    expect(own.statusCode).toBe(200);
    expect(CourseAnalyticsSchema.parse(own.json())).toEqual(COURSE_ANALYTICS);
    expect(other.statusCode).toBe(403);
    expect(calls).toEqual([['getCourseAnalytics', 'crs_1', SCOPE]]);
  });

  it('answers 404 for a course that does not exist', async () => {
    const res = await get('/api/courses/crs_9/analytics');

    expect(res.statusCode).toBe(404);
  });
});

describe('overview route', () => {
  it('returns the five counts to an analytics:read holder', async () => {
    const res = await get('/api/overview');

    expect(res.statusCode).toBe(200);
    expect(OverviewSchema.parse(res.json())).toEqual(OVERVIEW);
    expect(calls).toEqual([['getOverview', SCOPE]]);
  });

  it('answers 403 without analytics:read', async () => {
    actor = actorWith({ ...who, org: ['people:read'] });
    const res = await get('/api/overview');

    expect(res.statusCode).toBe(403);
    expect(calls).toEqual([]);
  });
});

describe('community analytics route', () => {
  it('returns the seven counts to a communities:moderate holder on it', async () => {
    actor = actorWith({ ...who, content: { cmy_1: ['communities:moderate'] } });
    const own = await get('/api/communities/cmy_1/analytics');
    const other = await get('/api/communities/cmy_2/analytics');

    expect(own.statusCode).toBe(200);
    expect(CommunityAnalyticsSchema.parse(own.json())).toEqual(COMMUNITY_ANALYTICS);
    expect(own.json()).not.toHaveProperty('commentsPerPost');
    expect(own.json()).not.toHaveProperty('postsPerSpace');
    expect(other.statusCode).toBe(403);
    expect(calls).toEqual([
      [
        'getCommunityAnalytics',
        'cmy_1',
        {
          ...SCOPE,
          communities: {
            reads: { org: false, content: [] },
            moderates: { org: false, content: ['cmy_1'] },
          },
        },
      ],
    ]);
  });

  it('answers 404 for a community that does not exist', async () => {
    const res = await get('/api/communities/cmy_9/analytics');

    expect(res.statusCode).toBe(404);
  });
});

describe('routes this replaced', () => {
  it('GET /api/students/:id/analytics is gone', async () => {
    const res = await get('/api/students/ou_james/analytics');

    expect(res.statusCode).toBe(404);
    expect(calls).toEqual([]);
  });
});
