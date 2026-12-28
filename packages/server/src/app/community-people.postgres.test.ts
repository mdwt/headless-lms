import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  CommunityMemberContactsPage,
  CommunityMemberDetail,
  CommunityMembersPage,
  Organization,
  RoleList,
  SpaceMember,
  SpaceMemberContactsPage,
  SpaceMembersPage,
  ViewerPermissions,
} from '../http/schemas/index.js';
import { buildServer } from '../http/server.js';
import type { ServerConfig } from '../http/config.js';
import { buildContainer, type Config } from './container.js';

const url = process.env.TEST_DATABASE_URL;

const tag = Math.random().toString(36).slice(2, 10);
const API = 'https://api.platform.test';
const ADMIN = 'https://admin.platform.test';

describe.skipIf(!url)('community people and the caller, end to end on Postgres', () => {
  let app: FastifyInstance;
  const cookies = new Map<string, string>();
  const emmaCookies = new Map<string, string>();
  const inviteUrls = new Map<string, string>();
  const emails = {
    sarah: `sarah-${tag}@example.com`,
    james: `james-${tag}@example.com`,
    emma: `emma-${tag}@example.com`,
  };
  let sarah = '';
  let james = '';
  let emma = '';
  let community = '';
  let space = '';

  async function call(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH',
    path: string,
    body?: unknown,
    jar = cookies,
  ) {
    const res = await app.inject({
      method,
      url: path,
      headers: {
        origin: ADMIN,
        ...(jar.size > 0 && {
          cookie: [...jar].map(([key, value]) => `${key}=${value}`).join('; '),
        }),
      },
      ...(body !== undefined && { payload: body as object }),
    });
    const setCookies = res.headers['set-cookie'];
    for (const line of setCookies ? [setCookies].flat() : []) {
      const [pair, ...attributes] = line.split(';');
      const [key, ...value] = pair!.split('=');
      if (attributes.some((attribute) => /max-age=0/i.test(attribute))) {
        jar.delete(key!.trim());
      } else {
        jar.set(key!.trim(), value.join('='));
      }
    }
    return res;
  }

  async function created(path: string, body: unknown): Promise<string> {
    const res = await call('POST', path, body);
    expect(res.statusCode, path).toBe(201);
    return (res.json() as { id: string }).id;
  }

  beforeAll(async () => {
    const config: Config = {
      databaseUrl: url!,
      authBaseURL: API,
      authSecret: 'a'.repeat(32),
      trustedOrigins: [ADMIN, API],
      credentialStoreKey: Buffer.alloc(32, 1).toString('base64'),
      cookieDomain: '.platform.test',
      adminAppUrl: ADMIN,
      deliveryExpirySeconds: 3600,
      memberImageMaxBytes: 1_000_000,
      memberFileMaxBytes: 1_000_000,
      logging: { level: 'error' },
      outbox: { enabled: false },
    };
    const container = await buildContainer(config, {
      adapters: {
        email: { send: async () => {} },
        templates: {
          render: async (id, ctx, params) => {
            const inviteUrl = (params as { inviteUrl?: string }).inviteUrl;
            if (inviteUrl) {
              inviteUrls.set(ctx.recipient.email, inviteUrl);
            }
            return { subject: id, html: id, text: id };
          },
        },
      },
    });
    const server: ServerConfig = {
      port: 0,
      host: '127.0.0.1',
      publicUrl: API,
      clientOrigins: [ADMIN],
      requestLogging: false,
      deliveryExpirySeconds: 3600,
      memberImageMaxBytes: 1_000_000,
      memberFileMaxBytes: 1_000_000,
      pubsubDatabaseUrl: url!,
      container: config,
    };
    app = await buildServer(server, container);
    await app.ready();

    const signedUp = await call('POST', '/api/auth/sign-up/email', {
      email: emails.sarah,
      password: 'correct horse battery',
      name: 'Sarah Lee',
    });
    expect(signedUp.statusCode).toBe(200);
    const acme = await call('POST', '/api/organizations', { name: 'Acme', slug: `acme-${tag}` });
    expect(acme.statusCode).toBe(201);
    await call('GET', '/api/auth/get-session?disableCookieCache=true');
    const invited = await call('POST', '/api/organizations/invites', {
      email: emails.james,
      roleKey: 'member',
      sendEmail: false,
    });
    expect(invited.statusCode).toBe(201);
    james = (invited.json() as { id: string }).id;
    const owner = await call('GET', '/api/organizations/people?status=active');
    sarah = (owner.json() as { rows: { id: string }[] }).rows[0]!.id;
    community = await created('/api/communities', { title: 'Spring cohort' });
    expect(
      (await call('PATCH', `/api/communities/${community}`, { status: 'published' })).statusCode,
    ).toBe(200);
    space = await created(`/api/communities/${community}/spaces`, {
      name: 'Clinic',
      accessRule: 'by_request',
    });
    const granted = await call('POST', '/api/entitlements', {
      orgUserId: james,
      contentId: community,
      expiresAt: null,
    });
    expect(granted.statusCode).toBe(201);

    const learn = await call('POST', '/api/apps', {
      name: 'Acme',
      slug: 'acme',
      domain: `https://learn.acme-${tag}.test`,
      courses: true,
      community: true,
    });
    expect(learn.statusCode).toBe(201);
    const invitedEmma = await call('POST', '/api/organizations/invites', {
      email: emails.emma,
      roleKey: 'member',
    });
    expect(invitedEmma.statusCode).toBe(201);
    emma = (invitedEmma.json() as { id: string }).id;
    const token = new URL(inviteUrls.get(emails.emma)!).searchParams.get('token');
    const emmaSignedUp = await call(
      'POST',
      '/api/auth/sign-up/email',
      { email: emails.emma, password: 'correct horse battery', name: 'Emma Stone' },
      emmaCookies,
    );
    expect(emmaSignedUp.statusCode).toBe(200);
    const accepted = await call(
      'POST',
      '/api/organizations/invites/accept',
      { token },
      emmaCookies,
    );
    expect(accepted.statusCode).toBe(200);
    await call('GET', '/api/auth/get-session?disableCookieCache=true', undefined, emmaCookies);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('lists the owner and the grant holder as members of the community, in one shape', async () => {
    const res = await call('GET', `/api/communities/${community}/members`);

    expect(res.statusCode).toBe(200);
    const page = CommunityMembersPage.parse(res.json());
    expect(page.total).toBe(2);
    expect(page.rows.map((row) => [row.orgUserId, row.opensEverySpace, row.team])).toEqual([
      [sarah, true, true],
      [james, false, false],
    ]);
    expect(page.rows[0]).toMatchObject({ roleName: 'Owner', displayName: 'Sarah Lee' });
    const detail = await call('GET', `/api/communities/${community}`);
    expect((detail.json() as { memberCount: number }).memberCount).toBe(page.total);
  });

  it('reads one member of the community as the member list shows them', async () => {
    const listed = CommunityMembersPage.parse(
      (await call('GET', `/api/communities/${community}/members`)).json(),
    );

    for (const row of listed.rows) {
      const res = await call('GET', `/api/communities/${community}/members/${row.orgUserId}`);
      expect(res.statusCode).toBe(200);
      expect(CommunityMemberDetail.parse(res.json())).toEqual(row);
    }
  });

  it('does not find a person who is not a member, nor any member for a caller who is not one', async () => {
    for (const orgUserId of [emma, 'ou_missing']) {
      const res = await call('GET', `/api/communities/${community}/members/${orgUserId}`);
      expect(res.statusCode, orgUserId).toBe(404);
    }
    const stranger = await call(
      'GET',
      `/api/communities/${community}/members/${james}`,
      undefined,
      emmaCookies,
    );
    expect(stranger.statusCode).toBe(404);
  });

  it('returns no email address with the members, and one per person with their contacts', async () => {
    const listed = await call('GET', `/api/communities/${community}/members`);
    const contacts = await call('GET', `/api/communities/${community}/members/contacts`);

    expect(listed.body).not.toContain('@example.com');
    expect(
      CommunityMemberContactsPage.parse(contacts.json()).rows.map((row) => [
        row.orgUserId,
        row.email,
      ]),
    ).toEqual([
      [sarah, emails.sarah],
      [james, emails.james],
    ]);
  });

  it('keeps who can still be placed in a space with notInSpace', async () => {
    const res = await call('GET', `/api/communities/${community}/members?notInSpace=${space}`);

    expect(CommunityMembersPage.parse(res.json()).rows.map((row) => row.orgUserId)).toEqual([
      james,
    ]);
  });

  it('answers each space membership command with the placement as the member list reads it', async () => {
    const added = await call('POST', `/api/spaces/${space}/members`, {
      orgUserId: james,
    });
    expect(added.statusCode).toBe(201);
    const placement = SpaceMember.parse(added.json());
    expect(placement).toMatchObject({ orgUserId: james, status: 'active', source: 'manual' });

    const listed = await call('GET', `/api/spaces/${space}/members`);
    const page = SpaceMembersPage.parse(listed.json());
    expect(page.rows).toEqual([placement]);
    expect(page.counts).toEqual({ requested: 0, invited: 0, active: 1, revoked: 0 });
    for (const response of [added, listed]) {
      expect(response.body).not.toContain('@example.com');
    }
    const contacts = await call('GET', `/api/spaces/${space}/members/contacts`);
    expect(SpaceMemberContactsPage.parse(contacts.json())).toEqual({
      ...page,
      rows: [{ ...placement, email: emails.james }],
    });

    const removed = await call('POST', `/api/spaces/${space}/members/${james}/remove`);
    expect(removed.statusCode).toBe(200);
    expect(SpaceMember.parse(removed.json())).toMatchObject({
      id: placement.id,
      status: 'revoked',
    });
    const revoked = await call('GET', `/api/spaces/${space}/members?status=revoked`);
    expect(SpaceMembersPage.parse(revoked.json()).rows.map((row) => row.id)).toEqual([
      placement.id,
    ]);
  });

  it("reads the caller's organization, permissions and grantable roles", async () => {
    const org = await call('GET', '/api/organizations/current');
    const permissions = await call('GET', '/api/access/permissions');
    const grantable = await call('GET', '/api/organizations/roles?grantable=true');

    expect(Organization.parse(org.json())).toMatchObject({ name: 'Acme', slug: `acme-${tag}` });
    expect(ViewerPermissions.parse(permissions.json())).toMatchObject({
      orgUserId: sarah,
      orgRole: { key: 'owner' },
      isOwner: true,
    });
    expect(RoleList.parse(grantable.json()).map((role) => role.key)).toEqual([
      'owner',
      'admin',
      'instructor',
      'moderator',
      'member',
    ]);
  });

  it('no longer serves the routes these replaced', async () => {
    for (const path of [
      `/api/communities/${community}/spaces/${space}/roster`,
      `/api/member/communities/${community}/directory`,
      '/api/member/viewer',
      '/api/member/org',
      '/api/access/api-keys/roles',
    ]) {
      expect((await call('GET', path)).statusCode, path).toBe(404);
    }
  });
});
