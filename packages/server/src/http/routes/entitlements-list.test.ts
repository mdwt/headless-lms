import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { Container } from '../../app/container.js';
import { registerAuth } from '../plugins/auth.js';
import { errorHandler } from '../plugins/error-handler.js';
import { entitlementsRoutes } from './entitlements.js';
import { dashboardRoutes } from './dashboard.js';
import { mcpEndpoints } from '../../app/mcp-endpoints.js';
import { actorWith } from '@headless-lms/core/organizations';
import type { Actor } from '@headless-lms/core/shared/actor';
import {
  EntitlementsServiceImpl,
  type EntitlementsRepository,
} from '@headless-lms/core/entitlements';
import {
  AdminReportServiceImpl,
  type AdminReportRepository,
  type EntitlementOverviewRecord,
} from '@headless-lms/core/reporting/admin';
import type { Entitlement } from '@headless-lms/core/types';
import { resolvedCaller } from '../test-caller.js';

const ORG = { id: 'org_1', name: 'Acme', slug: 'acme', externalId: 'org_1' };
const READER = actorWith({ id: 'ou_sarah', orgId: ORG.id, org: ['access:read'] });
const ADMIN = actorWith({
  id: 'ou_sarah',
  orgId: ORG.id,
  org: ['access:read', 'people:read', 'courses:read'],
});
const INSTRUCTOR = actorWith({
  id: 'ou_james',
  orgId: ORG.id,
  content: { crs_1: ['courses:read', 'progress:read'] },
});

const GRANT: Entitlement = {
  orgId: ORG.id,
  id: 'ent_1',
  orgUserId: 'ou_emma',
  bundleId: null,
  contentId: 'crs_1',
  status: 'active',
  source: 'manual',
  grantedAt: new Date('2026-10-01T00:00:00.000Z'),
  expiresAt: null,
  revokedAt: null,
  createdAt: new Date('2026-10-01T00:00:00.000Z'),
  updatedAt: new Date('2026-10-01T00:00:00.000Z'),
};

const RECORD: EntitlementOverviewRecord = {
  ...GRANT,
  target: { type: 'course', id: 'crs_1', title: 'Wheel Throwing' },
  profile: {
    id: 'ou_emma',
    status: 'active',
    firstName: 'Emma',
    lastName: 'Stone',
    email: 'emma@example.com',
    image: null,
    displayName: null,
    headline: null,
    bio: null,
    imageAssetOrgId: null,
    imageAssetId: null,
  },
};

const list = vi.fn<EntitlementsRepository['list']>();
const overview = vi.fn<AdminReportRepository['entitlements']>();
const entitlements = new EntitlementsServiceImpl({
  repo: { list } as unknown as EntitlementsRepository,
  content: {} as never,
  permissions: {} as never,
  fileUrls: {} as never,
  uow: {} as never,
});
const admin = new AdminReportServiceImpl({
  repo: { entitlements: overview } as unknown as AdminReportRepository,
  comments: { commentCounts: async () => ({ pending: 0, published: 0, removed: 0, reported: 0 }) },
  moderation: { moderationCounts: async () => null },
  events: { findEvent: async () => null },
  files: { fileLinks: async () => ({}) },
});
let actor: Actor = READER;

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
  entitlements,
  reporting: { admin },
} as unknown as Container;

let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  registerAuth(app, container);
  await entitlementsRoutes(app, container);
  await dashboardRoutes(app, container);
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  list.mockReset();
  list.mockResolvedValue({ rows: [GRANT], total: 1, page: 1, pageSize: 20 });
  overview.mockReset();
  overview.mockResolvedValue({ rows: [RECORD], total: 1, page: 1, pageSize: 20 });
});

describe('entitlements list route', () => {
  beforeEach(() => {
    actor = READER;
  });

  it('lists the grants as they are stored, filtered on their own columns', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/entitlements?bundleId=bnd_1&orgUserId=ou_emma&status=expired&source=manual&sort=-expiresAt',
    });
    expect(res.statusCode).toBe(200);
    const [row] = res.json().rows;
    expect(Object.keys(row).sort()).toEqual(Object.keys(GRANT).sort());
    expect(list).toHaveBeenCalledWith('org_1', {
      page: 1,
      pageSize: 20,
      bundleId: 'bnd_1',
      orgUserId: 'ou_emma',
      status: ['expired'],
      source: ['manual'],
      sort: '-expiresAt',
    });
  });

  it('refuses a search, a type and the holder and title sorts', async () => {
    for (const query of ['sort=name', 'sort=-email', 'sort=title', 'search=emma', 'type=course']) {
      const res = await app.inject({ method: 'GET', url: `/api/entitlements?${query}` });
      expect(res.statusCode, query).toBe(400);
    }
    expect(list).not.toHaveBeenCalled();
  });

  it('refuses a caller without access:read, progress:read on the course included', async () => {
    actor = INSTRUCTOR;
    const res = await app.inject({ method: 'GET', url: '/api/entitlements?contentId=crs_1' });
    expect(res.statusCode).toBe(403);
    expect(list).not.toHaveBeenCalled();
  });
});

describe('entitlements overview route', () => {
  beforeEach(() => {
    actor = ADMIN;
  });

  it('lists the grants with each holder and what each opens', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/overview/entitlements?search=emma&sort=title&type=course&contentId=crs_1',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().rows[0]).toMatchObject({
      id: 'ent_1',
      person: { id: 'ou_emma', firstName: 'Emma', email: 'emma@example.com' },
      target: { type: 'course', id: 'crs_1', title: 'Wheel Throwing' },
    });
    expect(res.json().rows[0]).not.toHaveProperty('profile');
    expect(overview).toHaveBeenCalledWith(
      'org_1',
      expect.objectContaining({
        search: 'emma',
        sort: 'title',
        type: 'course',
        contentId: 'crs_1',
      }),
    );
  });

  it('refuses a caller missing access:read or people:read', async () => {
    for (const caller of [
      READER,
      INSTRUCTOR,
      actorWith({ id: 'ou_emma', orgId: ORG.id, org: ['people:read'] }),
    ]) {
      actor = caller;
      const res = await app.inject({ method: 'GET', url: '/api/overview/entitlements' });
      expect(res.statusCode).toBe(403);
    }
    expect(overview).not.toHaveBeenCalled();
  });
});
