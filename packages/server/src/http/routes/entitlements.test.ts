import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { entitlementsQueryAccess, type EntitlementsQueries } from '@headless-lms/core/entitlements';
import { actorWith } from '@headless-lms/core/organizations';
import type { Actor } from '@headless-lms/core/shared/actor';
import { NotFoundError } from '@headless-lms/core/shared/errors';
import { guardQueries } from '@headless-lms/core/shared/queries';
import type {
  CourseLearner,
  Entitlement,
  EntitlementListItem,
  EventAnalytics,
  EventAttendee,
} from '@headless-lms/core/types';
import type { Container } from '../../app/container.js';
import { registerAuth } from '../plugins/auth.js';
import { errorHandler } from '../plugins/error-handler.js';
import { mcpEndpoints } from '../../app/mcp-endpoints.js';
import {
  CourseLearnersPage,
  EnrollmentSeries,
  EntitlementsPage,
  EventAnalytics as EventAnalyticsSchema,
  EventAttendeesPage,
} from '../schemas/index.js';
import { resolvedCaller, resolvesTo } from '../test-caller.js';
import { courseAnalyticsRoutes } from './course-analytics.js';
import { dashboardRoutes } from './dashboard.js';
import { entitlementsRoutes } from './entitlements.js';
import { eventsRoutes } from './events.js';

const ORG = { id: 'org_1', name: 'Acme', slug: 'acme', externalId: 'org_1' };
const orgUser = { id: 'ou_sarah', orgId: ORG.id, status: 'active' };
const SCOPE = { orgId: ORG.id, viewerId: orgUser.id };
const STAFF = actorWith({
  id: orgUser.id,
  orgId: ORG.id,
  org: ['access:write', 'people:read', 'analytics:read', 'events:read'],
});
const INSTRUCTOR = actorWith({
  id: orgUser.id,
  orgId: ORG.id,
  content: { crs_1: ['progress:read'] },
});
const MEMBER = actorWith({ id: orgUser.id, orgId: ORG.id });
const GRANTED = new Date('2026-10-01T09:00:00.000Z');
let actor: Actor = STAFF;

const STORED: Entitlement = {
  orgId: ORG.id,
  id: 'ent_1',
  orgUserId: 'ou_james',
  bundleId: null,
  contentId: 'crs_1',
  status: 'active',
  source: 'manual',
  grantedAt: GRANTED,
  expiresAt: null,
  revokedAt: null,
  createdAt: GRANTED,
  updatedAt: GRANTED,
};
const GRANT: EntitlementListItem = {
  ...STORED,
  status: 'expired',
  expiresAt: new Date('2026-10-20T09:00:00.000Z'),
  firstName: 'James',
  lastName: 'Park',
  email: 'james@example.com',
  image: null,
  target: { type: 'course', id: 'crs_1', title: 'Spanish Basics' },
};
const ATTENDEE: EventAttendee = {
  orgUserId: 'ou_james',
  name: 'James Park',
  email: 'james@example.com',
  avatarUrl: null,
  source: 'bundle',
  grantedAt: GRANTED,
};
const LEARNER: CourseLearner = {
  id: 'ou_james',
  firstName: 'James',
  lastName: 'Park',
  email: 'james@example.com',
  image: null,
  contentId: 'course_1',
  bundleId: null,
  status: 'active',
  source: 'manual',
  grantedAt: GRANTED,
  expiresAt: null,
  revokedAt: null,
  totalActivities: 4,
  completedActivities: 1,
  progress: 25,
  lastActivityAt: new Date('2026-10-02T09:00:00.000Z'),
  completedAt: null,
};
const COUNTS = { active: 1, expired: 0, revoked: 0 };
const EVENT_ANALYTICS: EventAnalytics = {
  eventId: 'evn_1',
  attendees: 9,
  bySource: { self: 6, manual: 1, automation: 1, bundle: 1 },
  revoked: 2,
  grantsOverTime: [
    { date: '2026-10-01', count: 5 },
    { date: '2026-10-03', count: 3 },
  ],
};

const calls: unknown[][] = [];

const port: EntitlementsQueries = {
  listEntitlements: async (query, scope) => {
    calls.push(['listEntitlements', query, scope]);
    return { rows: [GRANT], total: 1, page: query.page, pageSize: query.pageSize };
  },
  getEntitlement: async (grantId) => {
    calls.push(['getEntitlement', grantId]);
    return { ...GRANT, id: grantId, status: 'active' };
  },
  listEventAttendees: async (eventId, query, scope) => {
    calls.push(['listEventAttendees', eventId, query, scope]);
    if (eventId !== 'evn_1') {
      throw new NotFoundError('Event', eventId);
    }
    return { rows: [ATTENDEE], total: 1, page: query.page, pageSize: query.pageSize };
  },
  listCourseLearners: async (courseId, query, scope) => {
    calls.push(['listCourseLearners', courseId, query, scope]);
    if (courseId !== 'crs_1') {
      throw new NotFoundError('Course', courseId);
    }
    return {
      rows: [LEARNER],
      total: 1,
      page: query.page,
      pageSize: query.pageSize,
      counts: COUNTS,
    };
  },
  listEnrollmentSeries: async (query, scope) => {
    calls.push(['listEnrollmentSeries', query, scope]);
    return [
      { date: '2026-10-01', count: 0 },
      { date: '2026-10-02', count: 3 },
    ];
  },
  listCommunityMembers: async () => {
    throw new Error('not used');
  },
  listSpaceMembers: async () => {
    throw new Error('not used');
  },
  listCommunityMemberContacts: async () => {
    throw new Error('not used');
  },
  getCommunityMember: async () => {
    throw new Error('not used');
  },
  listSpaceMemberContacts: async () => {
    throw new Error('not used');
  },
  getSpaceMember: async () => {
    throw new Error('not used');
  },
  getEventAnalytics: async (eventId, scope) => {
    calls.push(['getEventAnalytics', eventId, scope]);
    if (eventId !== 'evn_1') {
      throw new NotFoundError('Event', eventId);
    }
    return EVENT_ANALYTICS;
  },
};

function command(name: string) {
  return async (...args: unknown[]) => {
    calls.push([name, ...args.slice(0, -1)]);
    return STORED;
  };
}

const container = {
  mcp: mcpEndpoints({
    authBaseURL: 'https://lms.example.com',
    adminAppUrl: 'https://admin.example.com',
  }),
  auth: {
    verify: async () => ({
      user: { id: 'usr_1', email: 'a@b.c' },
      session: { activeOrganizationId: ORG.id },
    }),
  },
  organizations: {
    getByExternalId: async () => ORG,
    getById: async () => ORG,
    getOrgUser: async () => orgUser,
    actorFor: async () => actor,
    ...resolvesTo(() => resolvedCaller(ORG, { id: 'usr_1' }, orgUser, actor)),
  },
  entitlements: { grant: command('grant'), revoke: command('revoke') },
  queries: { entitlements: guardQueries<EntitlementsQueries>(port, entitlementsQueryAccess) },
  identity: { getUserByExternalId: async () => ({ id: 'usr_1' }) },
  requestContext: { set: () => {} },
  content: {},
} as unknown as Container;

let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  registerAuth(app, container);
  await entitlementsRoutes(app, container);
  await eventsRoutes(app, container);
  await courseAnalyticsRoutes(app, container);
  await dashboardRoutes(app, container);
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  actor = STAFF;
  calls.length = 0;
});

const NOWHERE = { org: false, content: [] };
const COMMUNITY_SCOPE = { ...SCOPE, communities: { reads: NOWHERE, moderates: NOWHERE } };
const GRANTS_SCOPE = { ...COMMUNITY_SCOPE, item: null };
const MODERATOR = actorWith({
  id: orgUser.id,
  orgId: ORG.id,
  content: { cmy_1: ['communities:moderate'] },
});
const MODERATOR_SCOPE = {
  ...SCOPE,
  communities: { reads: NOWHERE, moderates: { org: false, content: ['cmy_1'] } },
};

describe('grant list route', () => {
  it('lists grants with the default page, in the shape the schema declares', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/entitlements' });

    expect(res.statusCode).toBe(200);
    expect(EntitlementsPage.parse(res.json())).toEqual({
      rows: [GRANT],
      total: 1,
      page: 1,
      pageSize: 20,
    });
    expect(res.json().rows[0]).toMatchObject({
      status: 'expired',
      grantedAt: GRANTED.toISOString(),
      target: { type: 'course', id: 'crs_1', title: 'Spanish Basics' },
    });
    expect(calls).toEqual([['listEntitlements', { page: 1, pageSize: 20 }, GRANTS_SCOPE]]);
  });

  it('passes every filter, the search and the sort to the query', async () => {
    await app.inject({
      method: 'GET',
      url: '/api/entitlements?search=%20ja%20&sort=-contentTitle&status=expired&status=revoked&source=manual,self&orgUserId=ou_james&bundleId=bnd_1&type=course&page=2&pageSize=5',
    });

    expect(calls).toEqual([
      [
        'listEntitlements',
        {
          page: 2,
          pageSize: 5,
          search: 'ja',
          sort: '-contentTitle',
          status: ['expired', 'revoked'],
          source: ['manual', 'self'],
          orgUserId: 'ou_james',
          bundleId: 'bnd_1',
          type: 'course',
        },
        GRANTS_SCOPE,
      ],
    ]);
  });

  it('refuses a sort, a status or a type it does not know', async () => {
    for (const query of ['sort=name', 'status=pending', 'type=bundle', 'pageSize=0']) {
      const res = await app.inject({ method: 'GET', url: `/api/entitlements?${query}` });
      expect(res.statusCode, query).toBe(400);
    }
    expect(calls).toEqual([]);
  });

  it('refuses a page or a page size that is not a number', async () => {
    for (const query of ['page=true', 'pageSize=true', 'page=', 'pageSize=five']) {
      const res = await app.inject({ method: 'GET', url: `/api/entitlements?${query}` });
      expect(res.statusCode, query).toBe(400);
      expect(res.json().message, query).toMatch(/^querystring\.page(Size)?: must be a number$/);
    }
    expect(calls).toEqual([]);
  });

  it("opens one course's grants to a caller who holds progress:read on it, and nothing else", async () => {
    actor = INSTRUCTOR;
    const own = await app.inject({ method: 'GET', url: '/api/entitlements?contentId=crs_1' });
    const other = await app.inject({ method: 'GET', url: '/api/entitlements?contentId=crs_2' });
    const all = await app.inject({ method: 'GET', url: '/api/entitlements' });

    expect(own.statusCode).toBe(200);
    expect(other.statusCode).toBe(403);
    expect(all.statusCode).toBe(403);
    expect(calls).toEqual([
      [
        'listEntitlements',
        { page: 1, pageSize: 20, contentId: 'crs_1' },
        { ...COMMUNITY_SCOPE, item: { id: 'crs_1', types: ['course'] } },
      ],
    ]);
  });

  it("passes a community moderator's reach to the query, which finds the community for a member only", async () => {
    actor = MODERATOR;
    const own = await app.inject({ method: 'GET', url: '/api/entitlements?contentId=cmy_1' });
    const other = await app.inject({ method: 'GET', url: '/api/entitlements?contentId=cmy_2' });

    expect(own.statusCode).toBe(200);
    expect(other.statusCode).toBe(403);
    expect(calls).toEqual([
      [
        'listEntitlements',
        { page: 1, pageSize: 20, contentId: 'cmy_1' },
        { ...MODERATOR_SCOPE, item: { id: 'cmy_1', types: ['community'] } },
      ],
    ]);
  });
});

describe('enrollment series route', () => {
  it("counts the organization's grants per day for an analytics:read holder", async () => {
    const res = await app.inject({ method: 'GET', url: '/api/entitlements/series' });

    expect(res.statusCode).toBe(200);
    expect(EnrollmentSeries.parse(res.json())).toEqual([
      { date: '2026-10-01', count: 0 },
      { date: '2026-10-02', count: 3 },
    ]);
    expect(calls).toEqual([
      ['listEnrollmentSeries', { days: 30 }, { ...COMMUNITY_SCOPE, item: null }],
    ]);
  });

  it("counts one item's grants for a progress:read holder on it", async () => {
    actor = INSTRUCTOR;
    const own = await app.inject({
      method: 'GET',
      url: '/api/entitlements/series?contentId=crs_1&days=7',
    });
    const other = await app.inject({
      method: 'GET',
      url: '/api/entitlements/series?contentId=crs_2',
    });
    const all = await app.inject({ method: 'GET', url: '/api/entitlements/series' });

    expect(own.statusCode).toBe(200);
    expect(other.statusCode).toBe(403);
    expect(all.statusCode).toBe(403);
    expect(calls).toEqual([
      [
        'listEnrollmentSeries',
        { days: 7, contentId: 'crs_1' },
        { ...COMMUNITY_SCOPE, item: { id: 'crs_1', types: ['course'] } },
      ],
    ]);
  });

  it("passes a community moderator's reach to the query, which finds the community for a member only", async () => {
    actor = MODERATOR;
    const own = await app.inject({
      method: 'GET',
      url: '/api/entitlements/series?contentId=cmy_1',
    });

    expect(own.statusCode).toBe(200);
    expect(calls).toEqual([
      [
        'listEnrollmentSeries',
        { days: 30, contentId: 'cmy_1' },
        { ...MODERATOR_SCOPE, item: { id: 'cmy_1', types: ['community'] } },
      ],
    ]);
  });

  it('refuses a window outside 1 to 365 days', async () => {
    for (const days of ['0', '366', 'week', 'true', '']) {
      const res = await app.inject({ method: 'GET', url: `/api/entitlements/series?days=${days}` });
      expect(res.statusCode, days).toBe(400);
    }
  });
});

describe('event attendees route', () => {
  it('lists the attendees of an event to an events:read holder', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/events/evn_1/attendees?pageSize=5' });

    expect(res.statusCode).toBe(200);
    expect(EventAttendeesPage.parse(res.json())).toEqual({
      rows: [ATTENDEE],
      total: 1,
      page: 1,
      pageSize: 5,
    });
    expect(calls).toEqual([['listEventAttendees', 'evn_1', { page: 1, pageSize: 5 }, SCOPE]]);
  });

  it('answers 404 for an event that does not exist and 403 without events:read', async () => {
    const missing = await app.inject({ method: 'GET', url: '/api/events/evn_9/attendees' });
    actor = MEMBER;
    const refused = await app.inject({ method: 'GET', url: '/api/events/evn_1/attendees' });

    expect(missing.statusCode).toBe(404);
    expect(refused.statusCode).toBe(403);
    expect(calls).toHaveLength(1);
  });
});

describe('course learners route', () => {
  it('lists the learners of a course to a progress:read holder on it', async () => {
    actor = INSTRUCTOR;
    const res = await app.inject({
      method: 'GET',
      url: '/api/courses/crs_1/learners?search=%20james%20&status=active&sort=-lastActivityAt&pageSize=5',
    });

    expect(res.statusCode).toBe(200);
    expect(CourseLearnersPage.parse(res.json())).toEqual({
      rows: [LEARNER],
      total: 1,
      page: 1,
      pageSize: 5,
      counts: COUNTS,
    });
    expect(calls).toEqual([
      [
        'listCourseLearners',
        'crs_1',
        { page: 1, pageSize: 5, search: 'james', status: 'active', sort: '-lastActivityAt' },
        SCOPE,
      ],
    ]);
  });

  it('refuses a sort it does not know, another course and a caller without progress:read', async () => {
    actor = INSTRUCTOR;
    const sort = await app.inject({ method: 'GET', url: '/api/courses/crs_1/learners?sort=email' });
    const other = await app.inject({ method: 'GET', url: '/api/courses/crs_2/learners' });
    actor = actorWith({ id: orgUser.id, orgId: ORG.id, content: { crs_1: ['courses:write'] } });
    const writer = await app.inject({ method: 'GET', url: '/api/courses/crs_1/learners' });

    expect(sort.statusCode).toBe(400);
    expect(other.statusCode).toBe(403);
    expect(writer.statusCode).toBe(403);
    expect(calls).toEqual([]);
  });

  it('answers 404 for a course that does not exist', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/courses/crs_9/learners' });

    expect(res.statusCode).toBe(404);
  });
});

describe('grant and revoke routes', () => {
  it('grants a content item or an event with one command and reads the grant back', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/entitlements',
      payload: { orgUserId: 'ou_james', contentId: 'evn_1', expiresAt: null },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ id: 'ent_1', status: 'active' });
    expect(calls).toEqual([
      ['grant', { orgUserId: 'ou_james', contentId: 'evn_1', expiresAt: null }],
      ['getEntitlement', 'ent_1'],
    ]);
  });

  it('revokes with one command and reads the grant back', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/entitlements/revoke',
      payload: { orgUserId: 'ou_james', bundleId: 'bnd_1' },
    });

    expect(res.statusCode).toBe(200);
    expect(calls).toEqual([
      ['revoke', { orgUserId: 'ou_james', bundleId: 'bnd_1' }],
      ['getEntitlement', 'ent_1'],
    ]);
  });

  it('answers 400 when expiresAt is in the past and grants a future time', async () => {
    const past = await app.inject({
      method: 'POST',
      url: '/api/entitlements',
      payload: {
        orgUserId: 'ou_james',
        contentId: 'crs_1',
        expiresAt: '2020-01-01T00:00:00.000Z',
      },
    });
    expect(past.statusCode).toBe(400);
    expect(calls).toEqual([]);

    const future = await app.inject({
      method: 'POST',
      url: '/api/entitlements',
      payload: {
        orgUserId: 'ou_james',
        contentId: 'crs_1',
        expiresAt: '2099-01-01T00:00:00.000Z',
      },
    });
    expect(future.statusCode).toBe(201);
    expect(calls[0]).toEqual([
      'grant',
      {
        orgUserId: 'ou_james',
        contentId: 'crs_1',
        expiresAt: new Date('2099-01-01T00:00:00.000Z'),
      },
    ]);
  });

  it('refuses a body that names both a content item and a bundle', async () => {
    const both = await app.inject({
      method: 'POST',
      url: '/api/entitlements',
      payload: { orgUserId: 'ou_james', contentId: 'crs_1', bundleId: 'bnd_1', expiresAt: null },
    });

    expect(both.statusCode).toBe(400);
    expect(calls).toEqual([]);
  });
});

describe('routes this replaced', () => {
  it.each([
    ['GET', '/api/overview/enrollments'],
    ['GET', '/api/courses/crs_1/analytics/enrollments'],
    ['POST', '/api/events/evn_1/attendees'],
    ['DELETE', '/api/events/evn_1/attendees/ou_james'],
    ['POST', '/api/member/events/evn_1/register'],
    ['POST', '/api/member/events/evn_1/unregister'],
  ] as const)('%s %s is gone', async (method, url) => {
    const res = await app.inject({ method, url, payload: method === 'GET' ? undefined : {} });

    expect(res.statusCode).toBe(404);
    expect(calls).toEqual([]);
  });
});

describe('event analytics route', () => {
  it('returns the figures of an event to an events:read holder, in the shape the schema declares', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/events/evn_1/analytics' });

    expect(res.statusCode).toBe(200);
    expect(EventAnalyticsSchema.parse(res.json())).toEqual(EVENT_ANALYTICS);
    expect(res.json()).not.toHaveProperty('capacity');
    expect(calls).toEqual([['getEventAnalytics', 'evn_1', SCOPE]]);
  });

  it('opens it with events:read on that event only', async () => {
    actor = actorWith({ id: orgUser.id, orgId: ORG.id, content: { evn_1: ['events:read'] } });
    const own = await app.inject({ method: 'GET', url: '/api/events/evn_1/analytics' });
    const other = await app.inject({ method: 'GET', url: '/api/events/evn_2/analytics' });

    expect(own.statusCode).toBe(200);
    expect(other.statusCode).toBe(403);
    expect(calls).toHaveLength(1);
  });

  it('answers 404 for an event that does not exist and 403 without events:read', async () => {
    const missing = await app.inject({ method: 'GET', url: '/api/events/evn_9/analytics' });
    actor = MEMBER;
    const refused = await app.inject({ method: 'GET', url: '/api/events/evn_1/analytics' });

    expect(missing.statusCode).toBe(404);
    expect(refused.statusCode).toBe(403);
    expect(calls).toHaveLength(1);
  });
});
