import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { Container } from '../../app/container.js';
import { registerAuth } from '../plugins/auth.js';
import { errorHandler } from '../plugins/error-handler.js';
import { communityModerationRoutes } from './community-moderation.js';
import { mcpEndpoints } from '../../app/mcp-endpoints.js';
import { entitlementsQueryAccess, type EntitlementsQueries } from '@headless-lms/core/entitlements';
import { actorWith } from '@headless-lms/core/organizations';
import type { Actor } from '@headless-lms/core/shared/actor';
import { NotFoundError } from '@headless-lms/core/shared/errors';
import { guardQueries } from '@headless-lms/core/shared/queries';
import type { CommunityMemberListItem, SpaceMemberDetail } from '@headless-lms/core/types';
import {
  CommunityMemberContactsPage,
  CommunityMemberDetail,
  CommunityMembersPage,
  SpaceMember,
  SpaceMemberContactsPage,
  SpaceMembersPage,
} from '../schemas/index.js';
import { resolvedCaller, resolvesTo } from '../test-caller.js';

const ORG = { id: 'org_1', name: 'Acme', slug: 'acme', externalId: 'org_1' };
const AT = '2026-10-29T12:00:00.000Z';
const EMMA = actorWith({
  id: 'ou_emma',
  orgId: ORG.id,
  content: { cmy_1: ['communities:moderate'] },
});
const MEMBER = actorWith({ id: 'ou_emma', orgId: ORG.id });
const calls: { method: string; args: unknown[] }[] = [];
const orgUser = { id: 'ou_emma', orgId: ORG.id };
let actor: Actor | null = EMMA;

function record(method: string, result: (...args: unknown[]) => unknown) {
  return async (...args: unknown[]) => {
    calls.push({ method, args });
    return result(...args);
  };
}

const SARAH: CommunityMemberListItem = {
  orgUserId: 'ou_sarah',
  firstName: 'Sarah',
  lastName: 'Jones',
  displayName: 'Sarah Jones',
  headline: 'Potter',
  bio: null,
  image: null,
  team: false,
  roleName: null,
  opensEverySpace: false,
};
const EMAIL = { email: 'sarah@example.com' };
const { opensEverySpace: _opens, ...person } = SARAH;
const PLACEMENT: SpaceMemberDetail = {
  id: 'spm_1',
  ...person,
  status: 'active',
  source: 'request',
  createdAt: new Date(AT),
  updatedAt: new Date(AT),
};
const SCOPE = {
  orgId: ORG.id,
  viewerId: 'ou_emma',
  communities: {
    reads: { org: false, content: [] },
    moderates: { org: false, content: ['cmy_1'] },
  },
};

const unused = async () => {
  throw new Error('not used');
};
const port: EntitlementsQueries = {
  listEntitlements: unused,
  getEntitlement: unused,
  listEventAttendees: unused,
  listCourseLearners: unused,
  listEnrollmentSeries: unused,
  getEventAnalytics: unused,
  listCommunityMembers: record('listCommunityMembers', (communityId, query) => {
    if (communityId === 'cmy_x') {
      throw new NotFoundError('Community', 'cmy_x');
    }
    const { page, pageSize } = query as { page: number; pageSize: number };
    return { rows: [SARAH], total: 1, page, pageSize };
  }) as EntitlementsQueries['listCommunityMembers'],
  listSpaceMembers: record('listSpaceMembers', (_spaceId, query) => {
    const { page, pageSize } = query as { page: number; pageSize: number };
    return {
      rows: [PLACEMENT],
      total: 1,
      page,
      pageSize,
      counts: { requested: 0, invited: 0, active: 1, revoked: 0 },
    };
  }) as EntitlementsQueries['listSpaceMembers'],
  listCommunityMemberContacts: record('listCommunityMemberContacts', (_communityId, query) => {
    const { page, pageSize } = query as { page: number; pageSize: number };
    return { rows: [{ ...SARAH, ...EMAIL }], total: 1, page, pageSize };
  }) as EntitlementsQueries['listCommunityMemberContacts'],
  getCommunityMember: record('getCommunityMember', (_communityId, orgUserId) => {
    if (orgUserId !== SARAH.orgUserId) {
      throw new NotFoundError('Community member', orgUserId as string);
    }
    return SARAH;
  }) as EntitlementsQueries['getCommunityMember'],
  listSpaceMemberContacts: record('listSpaceMemberContacts', (_spaceId, query) => {
    const { page, pageSize } = query as { page: number; pageSize: number };
    return {
      rows: [{ ...PLACEMENT, ...EMAIL }],
      total: 1,
      page,
      pageSize,
      counts: { requested: 0, invited: 0, active: 1, revoked: 0 },
    };
  }) as EntitlementsQueries['listSpaceMemberContacts'],
  getSpaceMember: record(
    'getSpaceMember',
    () => PLACEMENT,
  ) as EntitlementsQueries['getSpaceMember'],
};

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
  identity: { getUserByExternalId: async () => ({ id: 'usr_1' }) },
  requestContext: { set: () => {} },
  queries: { entitlements: guardQueries<EntitlementsQueries>(port, entitlementsQueryAccess) },
  entitlements: {
    addSpaceMember: record('addSpaceMember', () => undefined),
    invite: record('invite', () => undefined),
    approve: record('approveSpaceRequest', () => undefined),
    decline: record('decline', () => undefined),
    remove: record('removeSpaceMember', () => undefined),
    requestJoin: record('requestJoin', () => undefined),
    accept: record('accept', () => undefined),
    refuse: record('refuse', () => undefined),
    leave: record('leave', () => undefined),
  },
} as unknown as Container;

let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  registerAuth(app, container);
  app.addHook('onRequest', app.requireOrgSession);
  await communityModerationRoutes(app, container);
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  calls.length = 0;
  actor = EMMA;
});

function last(method: string) {
  return calls.filter((call) => call.method === method).at(-1)?.args;
}

describe('community moderation routes', () => {
  it('lists the members of a community through one query, paged, searched and filtered', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/communities/cmy_1/members?page=2&pageSize=5&search=sarah&team=false&notInSpace=spc_1&excluding=ou_a,ou_b&sort=-lastName',
    });
    expect(res.statusCode).toBe(200);
    expect(CommunityMembersPage.parse(res.json())).toEqual({
      rows: [SARAH],
      total: 1,
      page: 2,
      pageSize: 5,
    });
    expect(calls).toEqual([
      {
        method: 'listCommunityMembers',
        args: [
          'cmy_1',
          {
            page: 2,
            pageSize: 5,
            search: 'sarah',
            team: false,
            notInSpace: 'spc_1',
            excluding: ['ou_a', 'ou_b'],
            sort: '-lastName',
          },
          SCOPE,
        ],
      },
    ]);
  });

  it('answers 404 for a community that does not exist', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/communities/cmy_x/members' });
    expect(res.statusCode).toBe(404);
  });

  it('reads one member of a community through one query', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/communities/cmy_1/members/ou_sarah' });
    expect(res.statusCode).toBe(200);
    expect(CommunityMemberDetail.parse(res.json())).toEqual(SARAH);
    expect(calls).toEqual([
      { method: 'getCommunityMember', args: ['cmy_1', 'ou_sarah', SCOPE] },
    ]);
  });

  it('answers 404 for a person the query does not find', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/communities/cmy_1/members/ou_james' });
    expect(res.statusCode).toBe(404);
  });

  it('refuses a sort it does not apply', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/communities/cmy_1/members?sort=email',
    });
    expect(res.statusCode).toBe(400);
    expect(calls).toEqual([]);
  });

  it('lists the placements of a space through one query', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/spaces/spc_1/members?page=2&pageSize=10&status=active&search=sa&sort=-updatedAt',
    });
    expect(res.statusCode).toBe(200);
    expect(SpaceMembersPage.parse(res.json())).toEqual({
      rows: [PLACEMENT],
      total: 1,
      page: 2,
      pageSize: 10,
      counts: { requested: 0, invited: 0, active: 1, revoked: 0 },
    });
    expect(last('listSpaceMembers')).toEqual([
      'spc_1',
      { page: 2, pageSize: 10, status: 'active', search: 'sa', sort: '-updatedAt' },
      SCOPE,
    ]);
  });

  it('gives a moderator the same lists with the email of each person', async () => {
    const members = await app.inject({
      method: 'GET',
      url: '/api/communities/cmy_1/members/contacts?search=sarah@&team=false',
    });
    expect(members.statusCode).toBe(200);
    expect(CommunityMemberContactsPage.parse(members.json()).rows).toEqual([
      { ...SARAH, ...EMAIL },
    ]);
    expect(last('listCommunityMemberContacts')).toEqual([
      'cmy_1',
      { page: 1, pageSize: 20, search: 'sarah@', team: false },
      SCOPE,
    ]);

    const placements = await app.inject({
      method: 'GET',
      url: '/api/spaces/spc_1/members/contacts?status=active',
    });
    expect(placements.statusCode).toBe(200);
    expect(SpaceMemberContactsPage.parse(placements.json()).rows).toEqual([
      { ...PLACEMENT, ...EMAIL },
    ]);
    expect(last('listSpaceMemberContacts')).toEqual([
      'spc_1',
      { page: 1, pageSize: 20, status: 'active' },
      SCOPE,
    ]);
  });

  it('refuses the email addresses to a caller who moderates nothing', async () => {
    actor = MEMBER;
    for (const url of [
      '/api/communities/cmy_1/members/contacts',
      '/api/spaces/spc_1/members/contacts',
    ]) {
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(403);
    }
    expect(calls).toEqual([]);
  });

  it('answers a moderator command with the placement as the query reads it afterwards', async () => {
    for (const [path, method] of [
      ['members', 'addSpaceMember'],
      ['invites', 'invite'],
    ] as const) {
      calls.length = 0;
      const res = await app.inject({
        method: 'POST',
        url: `/api/spaces/spc_1/${path}`,
        payload: { orgUserId: 'ou_sarah' },
      });
      expect(res.statusCode).toBe(201);
      expect(SpaceMember.parse(res.json())).toEqual(PLACEMENT);
      expect(calls).toEqual([
        { method, args: ['spc_1', 'ou_sarah', EMMA] },
        { method: 'getSpaceMember', args: ['spc_1', 'ou_sarah', SCOPE] },
      ]);
    }
    for (const [action, method] of [
      ['approve', 'approveSpaceRequest'],
      ['remove', 'removeSpaceMember'],
    ] as const) {
      calls.length = 0;
      const res = await app.inject({
        method: 'POST',
        url: `/api/spaces/spc_1/members/ou_sarah/${action}`,
      });
      expect(res.statusCode).toBe(200);
      expect(SpaceMember.parse(res.json())).toEqual(PLACEMENT);
      expect(calls).toEqual([
        { method, args: ['spc_1', 'ou_sarah', EMMA] },
        { method: 'getSpaceMember', args: ['spc_1', 'ou_sarah', SCOPE] },
      ]);
    }
    calls.length = 0;
    const declined = await app.inject({
      method: 'POST',
      url: '/api/spaces/spc_1/members/ou_sarah/decline',
    });
    expect(declined.statusCode).toBe(204);
    expect(calls).toEqual([{ method: 'decline', args: ['spc_1', 'ou_sarah', EMMA] }]);
  });

  it("acts on the caller's own placement beside the other membership routes", async () => {
    for (const [path, method, status] of [
      ['requests', 'requestJoin', 201],
      ['accept', 'accept', 200],
    ] as const) {
      calls.length = 0;
      const res = await app.inject({
        method: 'POST',
        url: `/api/spaces/spc_1/${path}`,
      });
      expect(res.statusCode).toBe(status);
      expect(SpaceMember.parse(res.json())).toEqual(PLACEMENT);
      expect(calls).toEqual([
        { method, args: ['spc_1', EMMA] },
        { method: 'getSpaceMember', args: ['spc_1', 'ou_emma', SCOPE] },
      ]);
    }
    for (const [path, method] of [
      ['refuse', 'refuse'],
      ['departure', 'leave'],
    ] as const) {
      calls.length = 0;
      const res = await app.inject({
        method: 'POST',
        url: `/api/spaces/spc_1/${path}`,
      });
      expect(res.statusCode).toBe(204);
      expect(calls).toEqual([{ method, args: ['spc_1', EMMA] }]);
    }
  });

  it('no longer serves the routes the member lists replaced', async () => {
    for (const [method, url] of [
      ['GET', '/api/communities/cmy_1/spaces/spc_1/roster'],
      ['GET', '/api/communities/cmy_1/spaces/spc_1/members'],
      ['POST', '/api/communities/cmy_1/spaces/spc_1/members/ou_sarah/approve'],
      ['POST', '/api/communities/cmy_1/spaces/spc_1/requests'],
      ['GET', '/api/member/communities/cmy_1/directory'],
      ['POST', '/api/member/communities/cmy_1/spaces/spc_1/requests'],
      ['POST', '/api/member/communities/cmy_1/spaces/spc_1/accept'],
      ['POST', '/api/member/communities/cmy_1/spaces/spc_1/refuse'],
      ['POST', '/api/member/communities/cmy_1/spaces/spc_1/departure'],
      ['GET', '/api/communities/cmy_1/spaces/spc_1/members'],
      ['POST', '/api/communities/cmy_1/spaces/spc_1/members'],
      ['POST', '/api/communities/cmy_1/spaces/spc_1/invites'],
      ['POST', '/api/communities/cmy_1/spaces/spc_1/members/ou_sarah/approve'],
      ['POST', '/api/communities/cmy_1/spaces/spc_1/requests'],
      ['POST', '/api/communities/cmy_1/spaces/spc_1/departure'],
    ] as const) {
      expect((await app.inject({ method, url })).statusCode, url).toBe(404);
    }
    expect(calls).toEqual([]);
  });

  it('no longer serves the queues or the post, comment, message and chat commands under the community', async () => {
    for (const [method, url] of [
      ['GET', '/api/communities/cmy_1/queue'],
      ['GET', '/api/communities/cmy_1/spaces/spc_1/queue'],
      ['POST', '/api/communities/cmy_1/posts/pst_1/approve'],
      ['POST', '/api/communities/cmy_1/posts/pst_1/remove'],
      ['POST', '/api/communities/cmy_1/posts/pst_1/restore'],
      ['POST', '/api/communities/cmy_1/posts/pst_1/flags/resolve'],
      ['POST', '/api/communities/cmy_1/comments/cmt_1/remove'],
      ['POST', '/api/communities/cmy_1/comments/cmt_1/flags/resolve'],
      ['POST', '/api/communities/cmy_1/messages/msg_1/flags/resolve'],
      ['POST', '/api/communities/cmy_1/chats/cht_1/lock'],
    ] as const) {
      const res = await app.inject({ method, url });
      expect(res.statusCode, url).toBe(404);
    }
  });

  it('refuses a person who is not an active member of the organization', async () => {
    actor = null;
    const res = await app.inject({
      method: 'POST',
      url: '/api/spaces/spc_1/members/ou_sarah/approve',
    });
    expect(res.statusCode).toBe(403);
    expect(calls).toHaveLength(0);
  });
});
