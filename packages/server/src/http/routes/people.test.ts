import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import {
  actorWith,
  organizationsQueryAccess,
  type OrganizationsQueries,
} from '@headless-lms/core/organizations';
import type { Actor } from '@headless-lms/core/shared/actor';
import { NotFoundError } from '@headless-lms/core/shared/errors';
import { guardQueries } from '@headless-lms/core/shared/queries';
import type { PersonDetail, RoleDetail, RoleHolderListItem } from '@headless-lms/core/types';
import type { Container } from '../../app/container.js';
import { registerAuth } from '../plugins/auth.js';
import { errorHandler } from '../plugins/error-handler.js';
import { mcpEndpoints } from '../../app/mcp-endpoints.js';
import { organizationsRoutes } from './organizations.js';
import { resolvedCaller, resolvesTo } from '../test-caller.js';

const ORG = { id: 'org_1', name: 'Acme', slug: 'acme', externalId: 'org_1' };
const orgUser = { id: 'ou_sarah', orgId: ORG.id, status: 'active' };
const ADMIN = actorWith({
  id: orgUser.id,
  orgId: ORG.id,
  org: ['people:write', 'roles:write'],
});
const MEMBER = actorWith({ id: orgUser.id, orgId: ORG.id });
const SCOPE = { orgId: ORG.id, viewerId: orgUser.id };
const JOINED = new Date('2026-01-02T09:00:00.000Z');
let actor: Actor = ADMIN;

const JAMES: PersonDetail = {
  id: 'ou_james',
  firstName: 'James',
  lastName: 'Park',
  email: 'james@example.com',
  image: null,
  status: 'active',
  joinedAt: JOINED,
  invitedAt: null,
  orgRole: { key: 'member', name: 'Member' },
  isOwner: false,
  items: [
    {
      contentId: 'crs_1',
      contentType: 'course',
      title: 'Spanish Basics',
      roleKey: 'instructor',
      roleName: 'Tutor',
    },
  ],
  entitlementCount: 2,
  avgProgress: 63,
  lastActiveAt: null,
};
const SHOWN = { ...JAMES, joinedAt: JOINED.toISOString() };
const HOLDER: RoleHolderListItem = {
  orgUserId: 'ou_james',
  roleKey: 'instructor',
  roleName: 'Tutor',
  contentId: 'crs_1',
  contentType: 'course',
  firstName: 'James',
  lastName: 'Park',
  email: 'james@example.com',
  image: null,
  communityMember: null,
};
const HOST: RoleDetail = {
  key: 'role_host',
  name: 'Host',
  description: '',
  base: 'moderator',
  levels: ['org', 'community'],
  team: true,
  permissions: ['communities:moderate'],
  system: false,
  added: true,
  customized: true,
  holders: 0,
  givable: true,
};

const calls: unknown[][] = [];

const port: OrganizationsQueries = {
  listPeople: async (query, scope) => {
    calls.push(['listPeople', query, scope]);
    return { rows: [JAMES], total: 1, page: query.page, pageSize: query.pageSize };
  },
  getPerson: async (orgUserId, scope) => {
    calls.push(['getPerson', orgUserId, scope]);
    if (orgUserId !== JAMES.id) {
      throw new NotFoundError('Person', orgUserId);
    }
    return JAMES;
  },
  listRoleHolders: async (contentId, query, scope) => {
    calls.push(['listRoleHolders', contentId, query, scope]);
    return { rows: [HOLDER], total: 1, page: query.page, pageSize: query.pageSize };
  },
  listRoles: async (query, scope) => {
    calls.push(['listRoles', query, scope]);
    return [HOST];
  },
  getRole: async (key, scope) => {
    calls.push(['getRole', key, scope]);
    return { ...HOST, key };
  },
  getOrganization: async (scope) => {
    calls.push(['getOrganization', scope]);
    return { id: ORG.id, name: ORG.name, slug: ORG.slug, createdAt: JOINED };
  },
  listApps: async () => {
    throw new Error('not read by these routes');
  },
  getOrgApp: async () => {
    throw new Error('not read by these routes');
  },
  getOrgNotificationCategories: async () => {
    throw new Error('not read by these routes');
  },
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
    ...resolvesTo(() => resolvedCaller(ORG, { id: 'usr_1' }, orgUser, actor)),
    setOrgRole: command('setOrgRole'),
    assignRole: command('assignRole'),
    unassignRole: command('unassignRole'),
    updateRole: command('updateRole'),
    createRole: command('createRole', 'role_host'),
    resetRole: command('resetRole'),
  },
  queries: { organizations: guardQueries<OrganizationsQueries>(port, organizationsQueryAccess) },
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
  await organizationsRoutes(app, container);
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  actor = ADMIN;
  calls.length = 0;
});

const PEOPLE = '/api/organizations/people';

describe('people routes', () => {
  it('lists people with the default page', async () => {
    const res = await app.inject({ method: 'GET', url: PEOPLE });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ rows: [SHOWN], total: 1, page: 1, pageSize: 20 });
    expect(calls).toEqual([['listPeople', { page: 1, pageSize: 20 }, SCOPE]]);
  });

  it('takes a filter with several values repeated or separated by commas', async () => {
    await app.inject({
      method: 'GET',
      url: `${PEOPLE}?status=active&status=invited&orgRole=member,%20admin&team=false&withoutAccessTo=crs_1&search=%20ja%20&email=%20James%40Example.com%20&sort=-avgProgress&page=2&pageSize=5`,
    });

    expect(calls).toEqual([
      [
        'listPeople',
        {
          page: 2,
          pageSize: 5,
          search: 'ja',
          email: 'James@Example.com',
          sort: '-avgProgress',
          status: ['active', 'invited'],
          orgRole: ['member', 'admin'],
          team: false,
          withoutAccessTo: 'crs_1',
        },
        SCOPE,
      ],
    ]);
  });

  it('takes repeated values that also hold commas', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `${PEOPLE}?status=active,invited&status=active&orgRole=member&orgRole=admin,%20instructor`,
    });

    expect(res.statusCode).toBe(200);
    expect(calls).toEqual([
      [
        'listPeople',
        {
          page: 1,
          pageSize: 20,
          status: ['active', 'invited'],
          orgRole: ['member', 'admin', 'instructor'],
        },
        SCOPE,
      ],
    ]);
  });

  it.each([
    'status=archived',
    'status=active,archived&status=invited',
    'sort=shoeSize',
    'team=maybe',
    'pageSize=500',
    'status=',
    'email=',
  ])('answers 400 to %s', async (query) => {
    const res = await app.inject({ method: 'GET', url: `${PEOPLE}?${query}` });

    expect(res.statusCode).toBe(400);
    expect(calls).toEqual([]);
  });

  it('opens one person, and answers 404 for an unknown id', async () => {
    const found = await app.inject({ method: 'GET', url: `${PEOPLE}/ou_james` });
    const missing = await app.inject({ method: 'GET', url: `${PEOPLE}/ou_nobody` });

    expect(found.statusCode).toBe(200);
    expect(found.json()).toEqual(SHOWN);
    expect(missing.statusCode).toBe(404);
  });

  it('pages the holders of a role on a content item', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/organizations/content/crs_1/roles?page=3&pageSize=10',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ rows: [HOLDER], total: 1, page: 3, pageSize: 10 });
    expect(calls).toEqual([['listRoleHolders', 'crs_1', { page: 3, pageSize: 10 }, SCOPE]]);
  });

  it('answers a role change with the person as the query reads them afterwards', async () => {
    const changes = [
      { method: 'PUT', url: `${PEOPLE}/ou_james/roles/org`, payload: { roleKey: 'admin' } },
      {
        method: 'PUT',
        url: `${PEOPLE}/ou_james/roles/content/crs_1`,
        payload: { roleKey: 'instructor' },
      },
      { method: 'DELETE', url: `${PEOPLE}/ou_james/roles/content/crs_1` },
    ] as const;

    for (const change of changes) {
      const res = await app.inject(change);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(SHOWN);
    }
    expect(calls).toEqual([
      ['setOrgRole', 'ou_james', 'admin'],
      ['getPerson', 'ou_james', SCOPE],
      ['assignRole', 'ou_james', 'crs_1', 'instructor'],
      ['getPerson', 'ou_james', SCOPE],
      ['unassignRole', 'ou_james', 'crs_1'],
      ['getPerson', 'ou_james', SCOPE],
    ]);
  });

  it('no longer serves the routes the people list replaced', async () => {
    for (const url of ['/api/students', '/api/students/ou_james', `${PEOPLE}/ou_james/roles`]) {
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(404);
    }
  });

  it('refuses every read to a caller without people:read', async () => {
    actor = MEMBER;

    for (const url of [PEOPLE, `${PEOPLE}/ou_james`, '/api/organizations/content/crs_1/roles']) {
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(403);
    }
    expect(calls).toEqual([]);
  });
});

describe('role routes', () => {
  const ROLES = '/api/organizations/roles';

  it('lists the roles and reads one', async () => {
    const list = await app.inject({ method: 'GET', url: ROLES });
    const one = await app.inject({ method: 'GET', url: `${ROLES}/role_host` });

    expect(list.json()).toEqual([HOST]);
    expect(one.json()).toEqual(HOST);
    expect(calls).toEqual([
      ['listRoles', {}, { ...SCOPE, grantable: null }],
      ['getRole', 'role_host', SCOPE],
    ]);
  });

  it('lists the roles a caller with api_keys:write can put on a key, with the grantable filter only', async () => {
    actor = actorWith({
      id: orgUser.id,
      orgId: ORG.id,
      org: ['api_keys:write'],
      content: { crs_1: ['courses:write'] },
    });

    const kept = await app.inject({ method: 'GET', url: `${ROLES}?grantable=true` });
    const every = await app.inject({ method: 'GET', url: `${ROLES}?grantable=false` });
    const wrong = await app.inject({ method: 'GET', url: `${ROLES}?grantable=maybe` });

    expect(kept.statusCode).toBe(200);
    expect(kept.json()).toEqual([HOST]);
    expect(every.statusCode).toBe(403);
    expect(wrong.statusCode).toBe(400);
    expect(calls).toEqual([
      [
        'listRoles',
        { grantable: true },
        {
          ...SCOPE,
          grantable: ['api_keys:read', 'api_keys:write', 'courses:read', 'courses:write'],
        },
      ],
    ]);
  });

  it('answers a role change with the role as the query reads it afterwards', async () => {
    const created = await app.inject({
      method: 'POST',
      url: ROLES,
      payload: { base: 'moderator', name: 'Host' },
    });
    const renamed = await app.inject({
      method: 'PATCH',
      url: `${ROLES}/role_host`,
      payload: { name: 'Host' },
    });
    const reset = await app.inject({ method: 'DELETE', url: `${ROLES}/moderator/customization` });

    expect(created.statusCode).toBe(201);
    expect(created.json()).toEqual(HOST);
    expect(renamed.json()).toEqual(HOST);
    expect(reset.json()).toEqual({ ...HOST, key: 'moderator' });
    expect(calls).toEqual([
      ['createRole', { base: 'moderator', name: 'Host' }],
      ['getRole', 'role_host', SCOPE],
      ['updateRole', 'role_host', { name: 'Host' }],
      ['getRole', 'role_host', SCOPE],
      ['resetRole', 'moderator'],
      ['getRole', 'moderator', SCOPE],
    ]);
  });

  it('refuses the role reads to a caller without roles:read', async () => {
    actor = MEMBER;

    expect((await app.inject({ method: 'GET', url: ROLES })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: `${ROLES}?grantable=true` })).statusCode).toBe(
      403,
    );
    expect((await app.inject({ method: 'GET', url: `${ROLES}/admin` })).statusCode).toBe(403);
    expect(calls).toEqual([]);
  });
});

describe('organization route', () => {
  it('refuses an organization name past 100 characters', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/organizations',
      payload: { name: 'n'.repeat(200_000), slug: 'too-long' },
    });
    expect(res.statusCode).toBe(400);
    expect(calls).toEqual([]);
  });

  it('reads the active organization for any member', async () => {
    actor = MEMBER;

    const res = await app.inject({ method: 'GET', url: '/api/organizations/current' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      id: ORG.id,
      name: ORG.name,
      slug: ORG.slug,
      createdAt: JOINED.toISOString(),
    });
    expect(calls).toEqual([['getOrganization', SCOPE]]);
  });
});
