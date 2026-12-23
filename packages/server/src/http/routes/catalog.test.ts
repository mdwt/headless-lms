import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { contentQueryAccess, type ContentQueries } from '@headless-lms/core/content';
import { actorWith } from '@headless-lms/core/organizations';
import type { Actor } from '@headless-lms/core/shared/actor';
import { NotFoundError } from '@headless-lms/core/shared/errors';
import { guardQueries } from '@headless-lms/core/shared/queries';
import type {
  ActivityDetail,
  BundleDetail,
  CourseDetail,
  DownloadDetail,
  ModuleListItem,
} from '@headless-lms/core/types';
import type { Container } from '../../app/container.js';
import { registerAuth } from '../plugins/auth.js';
import { errorHandler } from '../plugins/error-handler.js';
import { mcpEndpoints } from '../../app/mcp-endpoints.js';
import { activitiesRoutes } from './activities.js';
import { bundlesRoutes } from './bundles.js';
import { coursesRoutes } from './courses.js';
import { downloadsRoutes } from './downloads.js';
import { resolvedCaller } from '../test-caller.js';

const ORG = { id: 'org_1', name: 'Acme', slug: 'acme', externalId: 'org_1' };
const orgUser = { id: 'ou_sarah', orgId: ORG.id, status: 'active' };
const OWNER = actorWith({ id: orgUser.id, orgId: ORG.id, owner: true });
const MEMBER = actorWith({ id: orgUser.id, orgId: ORG.id });
const TUTOR = actorWith({
  id: orgUser.id,
  orgId: ORG.id,
  content: { crs_1: ['courses:read'] },
});
const SCOPE = { orgId: ORG.id, viewerId: orgUser.id };
const ALL = { ...SCOPE, reads: { org: true, content: [] } };
const AT = new Date('2026-01-02T09:00:00.000Z');
const WHEN = AT.toISOString();
let actor: Actor = OWNER;

const COURSE: CourseDetail = {
  orgId: ORG.id,
  id: 'crs_1',
  type: 'course',
  title: 'Spanish Basics',
  slug: 'spanish-basics',
  description: '',
  status: 'published',
  category: 'Language',
  thumbnailAssetId: 'ast_cover',
  settings: { transcriptDownloads: false },
  createdAt: AT,
  updatedAt: AT,
  thumbnailUrl: 'https://cdn.test/public/org_1/crs_1/ast_cover',
  lessonCount: 4,
  progress: {
    percent: 25,
    completedLessons: 1,
    startedLessons: 1,
    completedAt: null,
    lastActivityAt: null,
  },
};
const COURSE_SHOWN = { ...COURSE, createdAt: WHEN, updatedAt: WHEN };
const MODULE: ModuleListItem = {
  orgId: ORG.id,
  id: 'mod_1',
  courseId: 'crs_1',
  title: 'Week 1',
  seq: 0,
  createdAt: AT,
  updatedAt: AT,
  activities: [
    { id: 'act_1', seq: 0, title: 'Hello', type: 'plate', published: true },
    { id: 'act_2', seq: 1, title: null, type: null, published: false },
  ],
};
const TREE_SHOWN = [{ ...MODULE, createdAt: WHEN, updatedAt: WHEN }];
const ACTIVITY: ActivityDetail = {
  orgId: ORG.id,
  id: 'act_1',
  moduleId: 'mod_1',
  courseId: 'crs_1',
  seq: 0,
  settings: { title: 'Hello', content: { type: 'plate', config: [] } },
  createdAt: AT,
  updatedAt: AT,
  files: [
    {
      assetId: 'ast_video',
      seq: 0,
      url: 'https://signed.test/ast_video',
      delivery: 'hls',
      downloadUrl: 'https://signed.test/ast_video?as=hello.mp4',
      filename: 'hello.mp4',
      contentType: 'video/mp4',
      size: 5000,
      kind: 'video',
    },
  ],
};
const ACTIVITY_SHOWN = { ...ACTIVITY, createdAt: WHEN, updatedAt: WHEN };
const DOWNLOAD: DownloadDetail = {
  orgId: ORG.id,
  id: 'dwn_1',
  type: 'download',
  title: 'Starter kit',
  slug: 'starter-kit',
  description: '',
  status: 'draft',
  category: '',
  thumbnailAssetId: null,
  createdAt: AT,
  updatedAt: AT,
  thumbnailUrl: null,
  fileCount: 1,
  totalSize: 2048,
  files: [
    {
      assetId: 'ast_pdf',
      seq: 0,
      displayName: null,
      filename: 'workbook.pdf',
      contentType: 'application/pdf',
      size: 2048,
      url: 'https://signed.test/ast_pdf?as=workbook.pdf',
    },
  ],
  accessCount: 3,
};
const DOWNLOAD_SHOWN = { ...DOWNLOAD, createdAt: WHEN, updatedAt: WHEN };
const { files: _files, accessCount: _accessCount, ...DOWNLOAD_ROW } = DOWNLOAD;
const BUNDLE: BundleDetail = {
  orgId: ORG.id,
  id: 'bun_1',
  name: 'Starter pack',
  createdAt: AT,
  updatedAt: AT,
  items: [{ contentId: 'crs_1', type: 'course', title: 'Spanish Basics' }],
};
const BUNDLE_SHOWN = { ...BUNDLE, createdAt: WHEN, updatedAt: WHEN };

const calls: unknown[][] = [];

function found<T>(name: string, id: string, known: string, value: T, ...rest: unknown[]): T {
  calls.push([name, id, ...rest]);
  if (id !== known) {
    throw new NotFoundError(name, id);
  }
  return value;
}

async function unused(): Promise<never> {
  throw new Error('not read by these routes');
}

const port: ContentQueries = {
  listContent: async (query, scope) => {
    calls.push(['listContent', query, scope]);
    return {
      rows: [{ id: 'crs_1', type: 'course', title: 'Spanish Basics', status: 'published' }],
      total: 1,
      page: query.page,
      pageSize: query.pageSize,
    };
  },
  listCourses: async (query, scope) => {
    calls.push(['listCourses', query, scope]);
    return { rows: [COURSE], total: 1, page: query.page, pageSize: query.pageSize };
  },
  getCourse: async (id, scope) => found('getCourse', id, COURSE.id, COURSE, scope),
  listModules: async (id, scope) => found('listModules', id, COURSE.id, [MODULE], scope),
  listActivities: async (id, scope) => found('listActivities', id, COURSE.id, [ACTIVITY], scope),
  getActivity: async (activityId, scope) =>
    found('getActivity', activityId, ACTIVITY.id, ACTIVITY, scope),
  listDownloads: async (query, scope) => {
    calls.push(['listDownloads', query, scope]);
    return { rows: [DOWNLOAD_ROW], total: 1, page: query.page, pageSize: query.pageSize };
  },
  getDownload: async (id, scope) => found('getDownload', id, DOWNLOAD.id, DOWNLOAD, scope),
  listBundles: async (query, scope) => {
    calls.push(['listBundles', query, scope]);
    return { rows: [BUNDLE], total: 1, page: query.page, pageSize: query.pageSize };
  },
  getBundle: async (id, scope) => found('getBundle', id, BUNDLE.id, BUNDLE, scope),
  listEvents: unused,
  getEvent: unused,
  getEventCalendarEntry: unused,
  listCommunities: unused,
  getCommunity: unused,
  listSpaces: unused,
  getSpace: unused,
  getCommunityNotificationCategories: unused,
};

function command(name: string, result?: unknown) {
  return async (...args: unknown[]) => {
    calls.push([name, ...args.slice(0, -1)]);
    return result;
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
    resolveCaller: async () => resolvedCaller(ORG, { id: 'usr_1' }, orgUser, actor),
  },
  content: {
    createCourse: command('createCourse', { id: 'crs_1' }),
    updateCourse: command('updateCourse'),
    deleteCourse: command('deleteCourse'),
    createModule: command('createModule', { id: 'mod_1' }),
    reorderModules: command('reorderModules'),
    updateModule: command('updateModule', { id: 'mod_1', courseId: 'crs_1' }),
    deleteModule: command('deleteModule', { id: 'mod_2', courseId: 'crs_1' }),
    reorderActivities: command('reorderActivities', { id: 'mod_1', courseId: 'crs_1' }),
    moveActivity: command('moveActivity', { id: 'act_1', courseId: 'crs_1' }),
    createActivity: command('createActivity', { id: 'act_1', courseId: 'crs_1' }),
    updateActivity: command('updateActivity', { id: 'act_1', courseId: 'crs_1' }),
    deleteActivity: command('deleteActivity', { id: 'act_2', courseId: 'crs_1' }),
    createDownload: command('createDownload', { id: 'dwn_1' }),
    updateDownload: command('updateDownload'),
    removeDownload: command('removeDownload'),
    addDownloadAsset: command('addDownloadAsset'),
    reorderDownloadAssets: command('reorderDownloadAssets'),
    renameDownloadAsset: command('renameDownloadAsset'),
    removeDownloadAsset: command('removeDownloadAsset'),
    createBundle: command('createBundle', { id: 'bun_1' }),
    updateBundle: command('updateBundle'),
    deleteBundle: command('deleteBundle'),
    addBundleItem: command('addBundleItem'),
    removeBundleItem: command('removeBundleItem'),
  },
  queries: { content: guardQueries<ContentQueries>(port, contentQueryAccess) },
  identity: { getUserByExternalId: async () => ({ id: 'usr_1' }) },
  requestContext: { set: () => {} },
} as unknown as Container;

let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  registerAuth(app, container);
  await coursesRoutes(app, container);
  await activitiesRoutes(app, container);
  await downloadsRoutes(app, container);
  await bundlesRoutes(app, container);
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  actor = OWNER;
  calls.length = 0;
});

const get = (url: string) => app.inject({ method: 'GET', url });

describe('content list route', () => {
  it('reads the type list, search and sort from the query', async () => {
    const res = await get(
      '/api/content?type=course,%20download&search=wheel&sort=-title&pageSize=50',
    );

    expect(res.statusCode).toBe(200);
    expect(res.json().rows).toEqual([
      { id: 'crs_1', type: 'course', title: 'Spanish Basics', status: 'published' },
    ]);
    expect(calls).toEqual([
      [
        'listContent',
        { page: 1, pageSize: 50, search: 'wheel', sort: '-title', type: ['course', 'download'] },
        {
          ...SCOPE,
          communities: { reads: { org: true, content: [] }, moderates: { org: true, content: [] } },
          types: [
            { type: 'course', reads: { org: true, content: [] } },
            { type: 'download', reads: { org: true, content: [] } },
          ],
        },
      ],
    ]);
  });

  it('reads a list of ids, once each', async () => {
    const res = await get('/api/content?ids=crs_1,dwn_2,crs_1');

    expect(res.statusCode).toBe(200);
    expect(calls[0]?.[1]).toMatchObject({ ids: ['crs_1', 'dwn_2'] });
  });

  it('refuses a type it does not know, a sort it does not apply, a page over 100 and over 100 ids', async () => {
    const tooMany = Array.from({ length: 101 }, (_, i) => `crs_${i}`).join(',');
    for (const query of [
      'type=course,bundle',
      'sort=createdAt',
      'pageSize=101',
      `ids=${tooMany}`,
    ]) {
      expect((await get(`/api/content?${query}`)).statusCode, query).toBe(400);
    }
    expect(calls).toEqual([]);
  });

  it('lists a member without permissions their communities only, and refuses a type the caller may not read', async () => {
    actor = MEMBER;
    expect((await get('/api/content')).statusCode).toBe(200);
    expect(calls[0]?.[2]).toMatchObject({ types: [{ type: 'community' }] });
    expect((await get('/api/content?type=course')).statusCode).toBe(403);
    actor = TUTOR;
    expect((await get('/api/content?type=download')).statusCode).toBe(403);
    expect(calls).toHaveLength(1);
  });
});

describe('course routes', () => {
  it('lists courses with the filters of the query and what the caller reads', async () => {
    const res = await get(
      '/api/courses?search=%20span%20&status=published&category=Language&category=Arts,%20crafts&granted=true&sort=-title&page=2&pageSize=5',
    );

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ rows: [COURSE_SHOWN], total: 1, page: 2, pageSize: 5 });
    expect(calls).toEqual([
      [
        'listCourses',
        {
          page: 2,
          pageSize: 5,
          search: 'span',
          status: ['published'],
          category: ['Language', 'Arts, crafts'],
          granted: true,
          sort: '-title',
        },
        ALL,
      ],
    ]);
  });

  it('serves the same list to a member, scoped to what they hold', async () => {
    actor = MEMBER;
    expect((await get('/api/courses')).statusCode).toBe(200);
    actor = TUTOR;
    expect((await get('/api/courses/crs_1')).json()).toEqual(COURSE_SHOWN);

    expect(calls).toEqual([
      ['listCourses', { page: 1, pageSize: 20 }, { ...SCOPE, reads: { org: false, content: [] } }],
      ['getCourse', 'crs_1', { ...SCOPE, reads: { org: false, content: ['crs_1'] } }],
    ]);
  });

  it.each(['status=archived', 'sort=shoeSize', 'granted=maybe', 'pageSize=500'])(
    'answers 400 to %s',
    async (query) => {
      expect((await get(`/api/courses?${query}`)).statusCode).toBe(400);
      expect(calls).toEqual([]);
    },
  );

  it('answers 404 for a course the query does not return', async () => {
    expect((await get('/api/courses/crs_hidden')).statusCode).toBe(404);
  });

  it('answers a create and an update with the course as the query reads it', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/courses',
      payload: { title: 'Spanish Basics' },
    });
    const updated = await app.inject({
      method: 'PATCH',
      url: '/api/courses/crs_1',
      payload: { status: 'published', settings: { transcriptDownloads: true } },
    });

    expect(created.statusCode).toBe(201);
    expect(created.json()).toEqual(COURSE_SHOWN);
    expect(updated.json()).toEqual(COURSE_SHOWN);
    expect(calls).toEqual([
      ['createCourse', { title: 'Spanish Basics', description: '', category: '' }],
      ['getCourse', 'crs_1', ALL],
      ['updateCourse', 'crs_1', { status: 'published', settings: { transcriptDownloads: true } }],
      ['getCourse', 'crs_1', ALL],
    ]);
  });

  it('refuses a setting it does not know', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/courses/crs_1',
      payload: { settings: { autoplay: true } },
    });

    expect(res.statusCode).toBe(400);
    expect(calls).toEqual([]);
  });
});

describe('module and activity routes', () => {
  it('reads the module tree, the activities and one activity', async () => {
    const tree = await get('/api/courses/crs_1/modules');
    const activities = await get('/api/courses/crs_1/activities');
    const one = await get('/api/activities/act_1');
    const missing = await get('/api/activities/act_9');

    expect(tree.json()).toEqual(TREE_SHOWN);
    expect(activities.json()).toEqual([ACTIVITY_SHOWN]);
    expect(one.json()).toEqual(ACTIVITY_SHOWN);
    expect(missing.statusCode).toBe(404);
    expect(calls).toEqual([
      ['listModules', 'crs_1', ALL],
      ['listActivities', 'crs_1', ALL],
      ['getActivity', 'act_1', ALL],
      ['getActivity', 'act_9', ALL],
    ]);
  });

  it('answers every module and activity command with the module tree', async () => {
    const commands = [
      { method: 'POST', url: '/api/courses/crs_1/modules', payload: { title: 'Week 1' } },
      {
        method: 'POST',
        url: '/api/courses/crs_1/modules/reorder',
        payload: { orderedIds: ['mod_1'] },
      },
      { method: 'PATCH', url: '/api/modules/mod_1', payload: { title: 'Week one' } },
      { method: 'DELETE', url: '/api/modules/mod_2' },
      {
        method: 'POST',
        url: '/api/modules/mod_1/activities/reorder',
        payload: { orderedIds: ['act_1'] },
      },
      {
        method: 'POST',
        url: '/api/activities/act_1/move',
        payload: { moduleId: 'mod_2', position: 0 },
      },
      {
        method: 'POST',
        url: '/api/modules/mod_1/activities',
        payload: { settings: { title: 'Hello' }, assetIds: ['ast_video'] },
      },
      {
        method: 'PATCH',
        url: '/api/activities/act_1',
        payload: { settings: { published: false } },
      },
      { method: 'DELETE', url: '/api/activities/act_2' },
    ] as const;

    for (const request of commands) {
      const res = await app.inject(request);
      expect(res.statusCode, request.url).toBe(200);
      expect(res.json()).toEqual(TREE_SHOWN);
    }
    for (const payload of [
      { moduleId: 'mod_2', position: -1 },
      { moduleId: 'mod_2', position: 1.5 },
      { position: 0 },
    ]) {
      const refused = await app.inject({
        method: 'POST',
        url: '/api/activities/act_1/move',
        payload,
      });
      expect(refused.statusCode).toBe(400);
    }
    for (const settings of ['Hello', 42, ['a']]) {
      const refused = await app.inject({
        method: 'POST',
        url: '/api/modules/mod_1/activities',
        payload: { settings },
      });
      expect(refused.statusCode).toBe(400);
      expect(refused.json().message).toMatch(/^body\.settings: /);
    }
    const read = ['listModules', 'crs_1', ALL];
    const tooLong = 'm'.repeat(200_000);
    for (const request of [
      { method: 'POST' as const, url: '/api/courses/crs_1/modules', payload: { title: tooLong } },
      { method: 'PATCH' as const, url: '/api/modules/mod_1', payload: { title: tooLong } },
    ]) {
      const refused = await app.inject(request);
      expect(refused.statusCode, request.url).toBe(400);
    }
    expect(calls).toEqual([
      ['createModule', 'crs_1', 'Week 1'],
      read,
      ['reorderModules', 'crs_1', ['mod_1']],
      read,
      ['updateModule', 'mod_1', 'Week one'],
      read,
      ['deleteModule', 'mod_2'],
      read,
      ['reorderActivities', 'mod_1', ['act_1']],
      read,
      ['moveActivity', 'act_1', { moduleId: 'mod_2', position: 0 }],
      read,
      ['createActivity', 'mod_1', { settings: { title: 'Hello' }, assetIds: ['ast_video'] }],
      read,
      ['updateActivity', 'act_1', { settings: { published: false } }],
      read,
      ['deleteActivity', 'act_2'],
      read,
    ]);
  });
});

describe('download routes', () => {
  it('lists downloads and reads one with its files', async () => {
    const list = await get('/api/downloads?granted=false&sort=title');
    const one = await get('/api/downloads/dwn_1');

    expect(list.json()).toEqual({
      rows: [{ ...DOWNLOAD_ROW, createdAt: WHEN, updatedAt: WHEN }],
      total: 1,
      page: 1,
      pageSize: 20,
    });
    expect(one.json()).toEqual(DOWNLOAD_SHOWN);
    expect(calls).toEqual([
      ['listDownloads', { page: 1, pageSize: 20, granted: false, sort: 'title' }, ALL],
      ['getDownload', 'dwn_1', ALL],
    ]);
  });

  it('answers every download command with the download as the query reads it', async () => {
    const commands = [
      { method: 'POST', url: '/api/downloads', payload: { title: 'Starter kit' } },
      { method: 'PATCH', url: '/api/downloads/dwn_1', payload: { status: 'published' } },
      { method: 'POST', url: '/api/downloads/dwn_1/assets', payload: { assetId: 'ast_pdf' } },
      {
        method: 'PUT',
        url: '/api/downloads/dwn_1/assets/order',
        payload: { assetIds: ['ast_pdf'] },
      },
      {
        method: 'PATCH',
        url: '/api/downloads/dwn_1/assets/ast_pdf',
        payload: { displayName: 'Workbook' },
      },
      { method: 'DELETE', url: '/api/downloads/dwn_1/assets/ast_old' },
    ] as const;

    for (const request of commands) {
      const res = await app.inject(request);
      expect(res.statusCode, request.url).toBe(request.url === '/api/downloads' ? 201 : 200);
      expect(res.json()).toEqual(DOWNLOAD_SHOWN);
    }
    const read = ['getDownload', 'dwn_1', ALL];
    expect(calls).toEqual([
      ['createDownload', { title: 'Starter kit', description: '', category: '' }],
      read,
      ['updateDownload', 'dwn_1', { status: 'published' }],
      read,
      ['addDownloadAsset', 'dwn_1', { assetId: 'ast_pdf' }],
      read,
      ['reorderDownloadAssets', 'dwn_1', ['ast_pdf']],
      read,
      ['renameDownloadAsset', 'dwn_1', 'ast_pdf', 'Workbook'],
      read,
      ['removeDownloadAsset', 'dwn_1', 'ast_old'],
      read,
    ]);
  });
});

describe('bundle routes', () => {
  it('lists bundles and reads one in the same shape', async () => {
    const list = await get('/api/bundles?search=start&sort=-name');
    const one = await get('/api/bundles/bun_1');

    expect(list.json()).toEqual({ rows: [BUNDLE_SHOWN], total: 1, page: 1, pageSize: 20 });
    expect(one.json()).toEqual(BUNDLE_SHOWN);
    expect((await get('/api/bundles/bun_9')).statusCode).toBe(404);
    expect((await get('/api/bundles?sort=title')).statusCode).toBe(400);
    expect(calls.slice(0, 2)).toEqual([
      ['listBundles', { page: 1, pageSize: 20, search: 'start', sort: '-name' }, SCOPE],
      ['getBundle', 'bun_1', SCOPE],
    ]);
  });

  it('answers every bundle command with the bundle as the query reads it', async () => {
    const commands = [
      { method: 'POST', url: '/api/bundles', payload: { name: 'Starter pack' } },
      { method: 'PATCH', url: '/api/bundles/bun_1', payload: { name: 'Starter' } },
      { method: 'POST', url: '/api/bundles/bun_1/items', payload: { contentId: 'crs_1' } },
      { method: 'DELETE', url: '/api/bundles/bun_1/items/crs_2' },
    ] as const;

    for (const request of commands) {
      const res = await app.inject(request);
      expect(res.statusCode, request.url).toBe(request.url === '/api/bundles' ? 201 : 200);
      expect(res.json()).toEqual(BUNDLE_SHOWN);
    }
    const read = ['getBundle', 'bun_1', SCOPE];
    expect(calls).toEqual([
      ['createBundle', { name: 'Starter pack' }],
      read,
      ['updateBundle', 'bun_1', { name: 'Starter' }],
      read,
      ['addBundleItem', 'bun_1', 'crs_1'],
      read,
      ['removeBundleItem', 'bun_1', 'crs_2'],
      read,
    ]);
  });

  it('refuses the bundle reads to a caller without bundles:read', async () => {
    actor = MEMBER;

    expect((await get('/api/bundles')).statusCode).toBe(403);
    expect((await get('/api/bundles/bun_1')).statusCode).toBe(403);
    expect(calls).toEqual([]);
  });
});

describe('routes the catalog queries replaced', () => {
  it.each([
    ['GET', '/api/courses/crs_1/activity-outline?keys=title'],
    ['GET', '/api/courses/crs_1/activity-assets'],
    ['GET', '/api/downloads/dwn_1/assets'],
    ['GET', '/api/bundles/bun_1/items'],
    ['PATCH', '/api/courses/crs_1/settings'],
  ] as const)('%s %s is gone', async (method, url) => {
    const res = await app.inject({ method, url, ...(method === 'PATCH' && { payload: {} }) });

    expect(res.statusCode).toBe(404);
    expect(calls).toEqual([]);
  });
});
