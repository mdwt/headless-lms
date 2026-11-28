import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { actorWith } from '@headless-lms/core/organizations';
import type { Container } from '../../../app/container.js';
import { registerAuth } from '../../plugins/auth.js';
import { errorHandler } from '../../plugins/error-handler.js';
import { mcpEndpoints } from '../../../app/mcp-endpoints.js';
import { memberCoursesRoutes } from './courses.js';
import { memberDownloadsRoutes } from './downloads.js';
import { memberCommentsRoutes } from './comments.js';
import { resolvedCaller } from '../../test-caller.js';

const ORG = { id: 'org_1', name: 'Acme', slug: 'acme', externalId: 'org_1' };
const ORG_USER = { id: 'ou_sarah', orgId: 'org_1', status: 'active', userId: 'usr_1' };
const SARAH = actorWith({ id: 'ou_sarah', orgId: 'org_1' });
const AT = '2026-11-01T09:00:00.000Z';
const calls: { method: string; args: unknown[] }[] = [];

const course = {
  orgId: 'org_1',
  id: 'crs_1',
  type: 'course',
  title: 'Wheel Throwing',
  slug: 'wheel-throwing',
  description: '',
  status: 'published',
  category: 'Pottery',
  thumbnailAssetId: null,
  thumbnailUrl: null,
  settings: { transcriptDownloads: false },
  createdAt: AT,
  updatedAt: AT,
  totalActivities: 12,
  completedActivities: 5,
  inProgressActivities: 2,
};

const download = {
  orgId: 'org_1',
  id: 'dl_1',
  type: 'download',
  title: 'Glaze recipes',
  slug: 'glaze-recipes',
  description: '',
  status: 'published',
  category: '',
  thumbnailAssetId: null,
  thumbnailUrl: null,
  createdAt: AT,
  updatedAt: AT,
  fileCount: 3,
};

const author = {
  id: 'ou_james',
  firstName: 'James',
  lastName: 'Hunt',
  displayName: 'James Hunt',
  headline: null,
  image: null,
  imageAssetId: null,
  imageUrl: null,
  team: false,
  roleName: null,
};

const comment = {
  id: 'cmt_1',
  activityId: 'act_1',
  postId: null,
  communityId: null,
  parentId: null,
  author,
  body: 'How wet should the clay be?',
  status: 'published',
  removedBy: null,
  reactions: {},
  mentions: [],
  createdAt: AT,
  updatedAt: AT,
};

const settings = { enabled: true, threaded: true, requireReview: false, reactions: true };

const lesson = {
  orgId: 'org_1',
  id: 'act_1',
  moduleId: 'mod_1',
  courseId: 'crs_1',
  seq: 0,
  settings: { title: 'Centring', content: { type: 'plate', version: 1, config: [] } },
  createdAt: AT,
  updatedAt: AT,
};

const outline = [
  {
    orgId: 'org_1',
    id: 'mod_1',
    courseId: 'crs_1',
    title: 'Basics',
    seq: 0,
    createdAt: AT,
    updatedAt: AT,
    activities: [{ ...lesson, settings: { title: 'Centring' } }],
  },
];

function pageOf(row: unknown) {
  return (query: unknown) => ({ rows: [row], total: 1, ...(query as object) });
}

function record(method: string, result: (...args: unknown[]) => unknown) {
  return async (...args: unknown[]) => {
    calls.push({ method, args });
    return result(...args);
  };
}

const container = {
  mcp: mcpEndpoints({
    authBaseURL: 'https://lms.example.com',
    adminAppUrl: 'https://admin.example.com',
  }),
  requestContext: { set: () => {} },
  auth: {
    verify: async () => ({
      user: { id: 'usr_1', email: 'a@b.c' },
      session: { activeOrganizationId: ORG.id },
    }),
  },
  organizations: {
    getByExternalId: async () => ORG,
    getOrgUser: async () => ORG_USER,
    actorFor: async () => SARAH,
    resolveCaller: async () => resolvedCaller(ORG, { id: 'usr_1' }, ORG_USER, SARAH),
  },
  identity: { getUserByExternalId: async () => ({ id: 'usr_1' }) },
  reporting: {
    member: {
      listCourses: record('listCourses', pageOf(course)),
      listDownloads: record('listDownloads', pageOf(download)),
      getCourseOutline: record('getCourseOutline', () => outline),
      summary: record('summary', () => ({
        courses: { notStarted: 3, inProgress: 2, completed: 1 },
        lessons: { completed: 14 },
      })),
      getCourseActivity: record('getCourseActivity', () => ({
        ...lesson,
        assetUrls: { ast_1: 'https://cdn.example.com/ast_1' },
      })),
    },
  },
  discussion: {
    activityComments: record('activityComments', (_id, query) => ({
      rows: [comment],
      total: 1,
      ...(query as object),
    })),
    activityCommentSettings: record('activityCommentSettings', () => settings),
    activityCommentSummary: record('activityCommentSummary', () => ({ comments: 7 })),
  },
} as unknown as Container;

let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  registerAuth(app, container);
  await memberCoursesRoutes(app, container);
  await memberDownloadsRoutes(app, container);
  await memberCommentsRoutes(app, container);
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  calls.length = 0;
});

function last(method: string) {
  return calls.filter((call) => call.method === method).at(-1)?.args;
}

describe('member learning routes', () => {
  it('pages your courses with their lesson counts and your progress on each', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/member/courses' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ rows: [course], total: 1, page: 1, pageSize: 20 });
    expect(last('listCourses')).toEqual([{ page: 1, pageSize: 20 }, SARAH]);
  });

  it('passes search, sort and the progress filter on to the course list', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/member/courses?page=2&pageSize=5&search=wheel&sort=-progress&progress=in_progress',
    });
    expect(res.statusCode).toBe(200);
    expect(last('listCourses')).toEqual([
      { page: 2, pageSize: 5, search: 'wheel', sort: '-progress', progress: 'in_progress' },
      SARAH,
    ]);
  });

  it.each(['sort=name', 'sort=-grantedAt', 'progress=started', 'status=published', 'pageSize=101'])(
    'refuses %s on the course list',
    async (query) => {
      const res = await app.inject({ method: 'GET', url: `/api/member/courses?${query}` });
      expect(res.statusCode).toBe(400);
    },
  );

  it('reads your course counts by progress and your completed lessons from the summary', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/member/summary' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      courses: { notStarted: 3, inProgress: 2, completed: 1 },
      lessons: { completed: 14 },
    });
    expect(last('summary')).toEqual([SARAH]);
  });

  it('pages your downloads with the number of files on each', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/member/downloads?search=glaze&sort=-title',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ rows: [download], total: 1, page: 1, pageSize: 20 });
    expect(last('listDownloads')).toEqual([
      { page: 1, pageSize: 20, search: 'glaze', sort: '-title' },
      SARAH,
    ]);
  });

  it.each(['sort=progress', 'kind=pdf'])('refuses %s on the download list', async (query) => {
    const res = await app.inject({ method: 'GET', url: `/api/member/downloads?${query}` });
    expect(res.statusCode).toBe(400);
  });

  it("reads a course's outline with the settings keys asked for", async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/member/courses/crs_1/outline?keys=title,title,published',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(outline);
    expect(last('getCourseOutline')).toEqual(['crs_1', ['title', 'published'], SARAH]);
  });

  it.each(['', '?keys=title&page=1', '?keys=a.b'])(
    'refuses the outline query %s',
    async (query) => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/member/courses/crs_1/outline${query}`,
      });
      expect(res.statusCode).toBe(400);
    },
  );

  it('reads one activity of a course with its file links', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/member/courses/crs_1/activities/act_1',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      ...lesson,
      assetUrls: { ast_1: 'https://cdn.example.com/ast_1' },
    });
    expect(last('getCourseActivity')).toEqual(['crs_1', 'act_1', SARAH]);
  });

  it('no longer serves the module and activity lists', async () => {
    for (const url of [
      '/api/member/courses/crs_1/modules',
      '/api/member/courses/crs_1/activities',
    ]) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(404);
    }
  });

  it("pages an activity's comments", async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/member/activities/act_1/comments?page=2&pageSize=5',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ rows: [comment], total: 1, page: 2, pageSize: 5 });
    expect(last('activityComments')).toEqual(['act_1', { page: 2, pageSize: 5 }, SARAH]);
  });

  it('pages from the first page of 20 by default', async () => {
    await app.inject({ method: 'GET', url: '/api/member/activities/act_1/comments' });
    expect(last('activityComments')?.[1]).toEqual({ page: 1, pageSize: 20 });
  });

  it('passes search and sort to the comments list and refuses an unknown parameter or sort', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/member/activities/act_1/comments?search=glaze&sort=-createdAt',
    });
    expect(res.statusCode).toBe(200);
    expect(last('activityComments')?.[1]).toEqual({
      page: 1,
      pageSize: 20,
      search: 'glaze',
      sort: '-createdAt',
    });
    for (const query of ['sort=updatedAt', 'limit=5']) {
      const refused = await app.inject({
        method: 'GET',
        url: `/api/member/activities/act_1/comments?${query}`,
      });
      expect(refused.statusCode, query).toBe(400);
    }
  });

  it('reads how many comments of an activity you can read from its summary', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/member/activities/act_1/comment-summary',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ comments: 7 });
    expect(last('activityCommentSummary')).toEqual(['act_1', SARAH]);
  });

  it("reads an activity's comment settings", async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/member/activities/act_1/comment-settings',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(settings);
    expect(last('activityCommentSettings')).toEqual(['act_1', SARAH]);
  });
});
