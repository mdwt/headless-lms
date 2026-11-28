import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { Container } from '../../app/container.js';
import { registerAuth } from '../plugins/auth.js';
import { errorHandler } from '../plugins/error-handler.js';
import { courseAnalyticsRoutes } from './course-analytics.js';
import { mcpEndpoints } from '../../app/mcp-endpoints.js';
import { actorWith } from '@headless-lms/core/organizations';
import type { Actor } from '@headless-lms/core/shared/actor';
import {
  AdminReportServiceImpl,
  type AdminReportRepository,
  type CourseLearner,
} from '@headless-lms/core/reporting/admin';
import type { OrgUserProfile } from '@headless-lms/core/organizations';
import { resolvedCaller } from '../test-caller.js';

const ORG = { id: 'org_1', name: 'Acme', slug: 'acme', externalId: 'org_1' };
const JAMES = actorWith({ id: 'ou_james', orgId: ORG.id, content: { crs_1: ['progress:read'] } });

const LEARNER: CourseLearner = {
  id: 'ou_sarah',
  firstName: 'Sarah',
  lastName: 'Jones',
  email: 'sarah@example.com',
  image: null,
  status: 'active',
  source: 'manual',
  grantedAt: '2026-10-01T00:00:00.000Z',
  expiresAt: null,
  revokedAt: null,
  totalActivities: 4,
  completedActivities: 1,
  progress: 25,
  lastActivityAt: '2026-10-02T00:00:00.000Z',
  completedAt: null,
};

const SARAH: OrgUserProfile = {
  id: 'ou_sarah',
  status: 'active',
  firstName: 'Sarah',
  lastName: 'Jones',
  email: 'sarah@example.com',
  image: null,
  displayName: null,
  headline: null,
  bio: null,
  imageAssetOrgId: null,
  imageAssetId: null,
};

const { firstName: _first, lastName: _last, email: _email, image: _image, ...RECORD } = LEARNER;

const PAGE = {
  rows: [LEARNER],
  total: 1,
  page: 1,
  pageSize: 20,
};

const courseLearners = vi.fn<AdminReportRepository['courseLearners']>();
const courseLearnerCounts = vi.fn<AdminReportRepository['courseLearnerCounts']>();
const commentCounts = vi.fn(async () => ({ pending: 1, published: 2, removed: 0, reported: 1 }));
const admin = new AdminReportServiceImpl({
  repo: { courseLearners, courseLearnerCounts } as unknown as AdminReportRepository,
  permissions: { permissionsOfMany: async () => new Map() },
  people: {
    getOrgUserProfilesByIds: async () => [SARAH],
    listOrgUserIds: async () => ['ou_sarah'],
    getOrgUsersByEmails: async () => [],
  },
  spaces: { everySpaceOpeners: async () => [] },
  comments: { commentCounts },
  moderation: { moderationCounts: async () => null },
  events: { findEvent: async () => null },
  fileUrls: {
    publicImage: (orgId, ownerId, assetId) => `https://cdn.test/${orgId}/${ownerId}/${assetId}`,
  },
  files: { fileLinks: async () => ({}) },
});
let actor: Actor = JAMES;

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
    getOrgUser: async () => ({ id: actor.id, orgId: ORG.id }),
    actorFor: async () => actor,
    resolveCaller: async () =>
      resolvedCaller(ORG, { id: 'usr_1' }, { id: actor.id, orgId: ORG.id }, actor),
  },
  identity: { getUserByExternalId: async () => ({ id: 'usr_1' }) },
  requestContext: { set: () => {} },
  reporting: { admin },
} as unknown as Container;

let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  registerAuth(app, container);
  await courseAnalyticsRoutes(app, container);
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  actor = JAMES;
  courseLearners.mockReset();
  courseLearners.mockResolvedValue({ ...PAGE, rows: [RECORD] });
  courseLearnerCounts.mockReset();
  courseLearnerCounts.mockResolvedValue({ active: 3, expired: 1, revoked: 2 });
  commentCounts.mockClear();
});

describe('course learners route', () => {
  it('lists the learners of a course to a progress:read holder on it', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/courses/crs_1/learners?search=sarah',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(PAGE);
    expect(courseLearners).toHaveBeenCalledWith('org_1', 'crs_1', {
      page: 1,
      pageSize: 20,
      search: 'sarah',
      people: ['ou_sarah'],
    });
  });

  it('passes the status filter and sort through', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/courses/crs_1/learners?status=revoked&sort=-lastActivityAt&pageSize=5',
    });
    expect(res.statusCode).toBe(200);
    expect(courseLearners).toHaveBeenCalledWith('org_1', 'crs_1', {
      page: 1,
      pageSize: 5,
      status: 'revoked',
      sort: '-lastActivityAt',
    });
  });

  it('refuses a sort it does not know', async () => {
    for (const sort of ['firstName', 'lastActiveAt', '-unknown']) {
      const res = await app.inject({
        method: 'GET',
        url: `/api/courses/crs_1/learners?sort=${sort}`,
      });
      expect(res.statusCode, sort).toBe(400);
    }
    const strict = await app.inject({ method: 'GET', url: '/api/courses/crs_1/learners?limit=5' });
    expect(strict.statusCode).toBe(400);
    expect(courseLearners).not.toHaveBeenCalled();
  });

  it('carries no counts on the page', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/courses/crs_1/learners' });
    expect(res.json()).not.toHaveProperty('counts');
  });

  it('refuses another course', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/courses/crs_2/learners' });
    expect(res.statusCode).toBe(403);
    expect(courseLearners).not.toHaveBeenCalled();
  });

  it('refuses anyone without progress:read', async () => {
    actor = actorWith({ id: 'ou_emma', orgId: ORG.id, content: { crs_1: ['courses:write'] } });
    const res = await app.inject({ method: 'GET', url: '/api/courses/crs_1/learners' });
    expect(res.statusCode).toBe(403);
    expect(courseLearners).not.toHaveBeenCalled();
  });

  it('answers 404 for a course that does not exist', async () => {
    courseLearners.mockResolvedValue(null);
    const res = await app.inject({ method: 'GET', url: '/api/courses/crs_1/learners' });
    expect(res.statusCode).toBe(404);
  });
});

describe('course summary route', () => {
  it('counts learners per grant status for a progress:read holder, without comments', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/courses/crs_1/summary' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      learners: { active: 3, expired: 1, revoked: 2 },
      comments: null,
    });
    expect(commentCounts).not.toHaveBeenCalled();
  });

  it('adds comments per status for a courses:moderate holder', async () => {
    actor = actorWith({
      id: 'ou_james',
      orgId: ORG.id,
      content: { crs_1: ['progress:read', 'courses:moderate'] },
    });
    const res = await app.inject({ method: 'GET', url: '/api/courses/crs_1/summary' });
    expect(res.json()).toEqual({
      learners: { active: 3, expired: 1, revoked: 2 },
      comments: { pending: 1, published: 2, removed: 0, reported: 1 },
    });
  });

  it('refuses a caller who can read neither part, and 404s for a course that does not exist', async () => {
    actor = actorWith({ id: 'ou_emma', orgId: ORG.id, content: { crs_1: ['courses:write'] } });
    expect(
      (await app.inject({ method: 'GET', url: '/api/courses/crs_1/summary' })).statusCode,
    ).toBe(403);
    actor = JAMES;
    courseLearnerCounts.mockResolvedValue(null);
    expect(
      (await app.inject({ method: 'GET', url: '/api/courses/crs_1/summary' })).statusCode,
    ).toBe(404);
  });
});
