import { describe, it, expect, vi, beforeEach } from 'vitest';
import { OrganizationServiceImpl } from './service.js';
import { OrgApps } from './apps.js';
import type {
  Accounts,
  ApiKeys,
  OrgAdmin,
  OrganizationsRepository,
  OrganizationsUnitOfWork,
  PlatformAccount,
  StoredApiKey,
} from './ports.js';
import type { Invite, Organization, OrgUser } from './model.js';
import type { StoredOrgRole } from './org-roles.js';
import type { AssignmentRow } from './effective-permissions.js';
import type { LibraryVideos } from '../assets/index.js';
import type { IdentityService } from '../identity/index.js';
import type { NewDomainEvent } from '../shared/ports.js';
import type { Actor } from '../shared/actor.js';
import type { App, ContentType, Permission, RoleAssignment } from '../types/index.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../shared/errors.js';
import { displayName } from '../shared/person-name.js';
import { InviteError, OrganizationRuleError } from './members.js';
import { hashInviteToken } from '../shared/invite-token.js';
import { createCapturingLogger } from '../shared/logger.js';
import type { Logger } from '../shared/ports.js';
import { DEFAULT_ROLES, RoleSetError, type RoleDefinition } from './default-roles.js';
import { ALL_PERMISSIONS } from './permissions.js';
import { organizationEvents } from './events.js';

const ORG = 'org_1';
const OWNER_KEY = 'owner';
const LEARN: App = {
  orgId: ORG,
  id: 'app_learn',
  name: 'Spanish Academy',
  slug: 'academy',
  domain: 'https://learn.test',
  courses: true,
  community: false,
};
const CLUB: App = {
  orgId: ORG,
  id: 'app_club',
  name: 'Spanish Club',
  slug: 'club',
  domain: 'https://club.test',
  courses: false,
  community: true,
};

interface Person {
  id: string;
  email: string;
  externalId: string | null;
  firstName: string | null;
  lastName: string | null;
}

function store(
  opts: {
    defaultRoles?: readonly RoleDefinition[];
    logger?: Logger;
    platform?: PlatformAccount;
    failAppendTypes?: readonly string[];
  } = {},
) {
  const { failAppendTypes = [], ...serviceOpts } = opts;
  const orgs = new Map<string, Organization>();
  const orgUsers = new Map<string, OrgUser>();
  const people = new Map<string, Person>();
  const invites = new Map<string, Invite>();
  const apps = new Map<string, App>();
  const settings = new Map<string, Record<string, unknown>>();
  const assignments: RoleAssignment[] = [];
  const storedRoles: StoredOrgRole[] = [];
  const content = new Map<string, ContentType>([
    ['crs_1', 'course'],
    ['crs_2', 'course'],
    ['cmy_1', 'community'],
  ]);
  const events: NewDomainEvent[] = [];
  const holdsGrant = new Set<string>();
  let seq = 0;
  const next = (prefix: string) => `${prefix}_${++seq}`;
  const now = new Date('2026-01-01T00:00:00Z');

  const save = (app: App): App => {
    apps.set(app.id, app);
    return app;
  };
  const toRow = (a: RoleAssignment): AssignmentRow => ({
    roleKey: a.roleKey,
    contentId: a.contentId,
    contentType: a.contentType,
  });

  const repo: OrganizationsRepository = {
    createApp: async (app) => save(app),
    listApps: async (orgId) => [...apps.values()].filter((app) => app.orgId === orgId),
    findAppByDomain: async (domain) =>
      [...apps.values()].find((app) => app.domain === domain) ?? null,
    updateApp: async (orgId, id, patch) => {
      const app = apps.get(id);
      if (!app || app.orgId !== orgId) {
        return null;
      }
      const defined = Object.fromEntries(
        Object.entries(patch).filter(([, value]) => value !== undefined),
      );
      return save({ ...app, ...defined });
    },
    deleteApp: async (orgId, id) => {
      const app = apps.get(id);
      if (!app || app.orgId !== orgId) {
        return null;
      }
      apps.delete(id);
      return app;
    },
    create: async (input) => {
      const org: Organization = {
        id: input.id,
        externalId: input.externalId ?? input.id,
        name: input.name,
        slug: input.slug,
        createdBy: input.createdBy,
        metadata: {},
        createdAt: now,
        updatedAt: now,
      };
      orgs.set(org.id, org);
      return org;
    },
    update: async (id, input) => {
      const org = orgs.get(id);
      if (!org) {
        return null;
      }
      const updated = {
        ...org,
        ...(input.name && { name: input.name }),
        ...(input.slug && { slug: input.slug }),
      };
      orgs.set(id, updated);
      return updated;
    },
    delete: async (id) => {
      const org = orgs.get(id);
      if (!org) {
        throw new Error('failed to delete organization');
      }
      orgs.delete(id);
      return org;
    },
    findById: async (id) => orgs.get(id) ?? null,
    listIds: async () => [...orgs.keys()],
    findByExternalId: async (id) => [...orgs.values()].find((o) => o.externalId === id) ?? null,
    findBySlug: async (slug) => [...orgs.values()].find((o) => o.slug === slug) ?? null,
    setMetadata: async (id, metadata) => {
      const updated = { ...orgs.get(id)!, metadata };
      orgs.set(id, updated);
      return updated;
    },
    findSettings: async (orgId, scopeId) => settings.get(`${orgId}:${scopeId}`) ?? null,
    patchSettings: async (orgId, scopeId, patch) => {
      const merged = { ...settings.get(`${orgId}:${scopeId}`), ...patch };
      settings.set(`${orgId}:${scopeId}`, merged);
      return merged;
    },
    upsertPendingInvite: async (orgId, input) => {
      const existing = [...invites.values()].find(
        (i) => i.orgId === orgId && i.email === input.email && i.status === 'pending',
      );
      const invite: Invite = {
        id: existing?.id ?? next('ivt'),
        orgId,
        email: input.email,
        ...(input.firstName !== null || input.lastName !== null
          ? { firstName: input.firstName, lastName: input.lastName }
          : { firstName: existing?.firstName ?? null, lastName: existing?.lastName ?? null }),
        roleKey: input.roleKey,
        status: 'pending',
        invitedBy: input.invitedBy,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
        createdAt: now,
        updatedAt: now,
      };
      invites.set(invite.id, invite);
      return invite;
    },
    setInviteStatus: async (_orgId, id, status) => {
      const invite = invites.get(id);
      if (!invite) {
        return null;
      }
      const updated = { ...invite, status: status as Invite['status'] };
      invites.set(id, updated);
      return updated;
    },
    setInviteRole: async (_orgId, id, roleKey, invitedBy) => {
      const invite = invites.get(id);
      if (!invite) {
        return null;
      }
      const updated = { ...invite, roleKey, invitedBy };
      invites.set(id, updated);
      return updated;
    },
    findInviteByTokenHash: async (hash) =>
      [...invites.values()].find((i) => i.tokenHash === hash) ?? null,
    findPendingInvite: async (orgId, email) =>
      [...invites.values()].find(
        (i) =>
          i.orgId === orgId &&
          i.email.toLowerCase() === email.toLowerCase() &&
          i.status === 'pending',
      ) ?? null,
    setInviteToken: async (_orgId, id, tokenHash, expiresAt, invitedBy) => {
      const invite = invites.get(id);
      if (!invite) {
        return null;
      }
      const updated = { ...invite, tokenHash, expiresAt, invitedBy };
      invites.set(id, updated);
      return updated;
    },
    findOrgUser: async (orgId, userId) =>
      [...orgUsers.values()].find((u) => u.orgId === orgId && u.userId === userId) ?? null,
    findOrgUsersByUser: async (userId) => [...orgUsers.values()].filter((u) => u.userId === userId),
    findOrgUserById: async (orgId, id) => {
      const u = orgUsers.get(id);
      return u && u.orgId === orgId ? u : null;
    },
    findOrgUsersByIds: async (_orgId, ids) =>
      ids.map((id) => orgUsers.get(id)).filter((u): u is OrgUser => u !== undefined),
    createOrgUser: async (input) => {
      if (
        [...orgUsers.values()].some((u) => u.orgId === input.orgId && u.userId === input.userId)
      ) {
        throw new ConflictError('That account already belongs to this organization');
      }
      const u: OrgUser = {
        id: next('orm'),
        orgId: input.orgId,
        userId: input.userId,
        status: input.status ?? 'active',
        createdAt: now,
        updatedAt: now,
      };
      orgUsers.set(u.id, u);
      return u;
    },
    updateOrgUser: async (_orgId, id, patch) => {
      const u = orgUsers.get(id);
      if (!u) {
        return null;
      }
      const updated = { ...u, ...(patch.status && { status: patch.status }) };
      orgUsers.set(id, updated);
      return updated;
    },
    deleteOrgUser: async (_orgId, id) => {
      const u = orgUsers.get(id);
      if (!u) {
        return null;
      }
      orgUsers.delete(id);
      for (let i = assignments.length - 1; i >= 0; i--) {
        if (assignments[i]!.orgUserId === id) {
          assignments.splice(i, 1);
        }
      }
      return u;
    },
    findOrgUsers: async (orgId, filter) =>
      [...orgUsers.values()]
        .filter(
          (u) =>
            u.orgId === orgId &&
            (filter.status === undefined || u.status === filter.status) &&
            (filter.ids === undefined || filter.ids.includes(u.id)) &&
            (filter.userIds === undefined || filter.userIds.includes(u.userId)),
        )
        .sort((a, b) => a.id.localeCompare(b.id)),
    callerFacts: async (authOrgId, authUserId, domain) => {
      const app = [...apps.values()].find((a) => a.domain === domain);
      const at = app ? { app, organization: orgs.get(app.orgId)! } : null;
      const org = [...orgs.values()].find((o) => o.externalId === authOrgId);
      if (!org) {
        return { caller: null, at };
      }
      const user = [...people.values()].find((p) => p.externalId === authUserId);
      const orgUser = user
        ? [...orgUsers.values()].find((u) => u.orgId === org.id && u.userId === user.id)
        : undefined;
      return {
        caller: {
          orgId: org.id,
          userId: user?.id ?? null,
          orgUser: orgUser
            ? {
                orgUserId: orgUser.id,
                status: orgUser.status,
                assignments: assignments.filter((a) => a.orgUserId === orgUser.id).map(toRow),
                storedRoles: [...storedRoles],
              }
            : null,
        },
        at,
      };
    },
    actorFacts: async (_orgId, id) => {
      const u = orgUsers.get(id);
      if (!u) {
        return null;
      }
      return {
        orgUserId: id,
        status: u.status,
        assignments: assignments.filter((a) => a.orgUserId === id).map(toRow),
        storedRoles: [...storedRoles],
      };
    },
    storedRoles: async () => [...storedRoles],
    saveStoredRole: async (_orgId, role) => {
      const i = storedRoles.findIndex((r) => r.key === role.key);
      if (i >= 0) {
        storedRoles[i] = role;
      } else {
        storedRoles.push(role);
      }
    },
    deleteStoredRole: async (_orgId, key) => {
      const i = storedRoles.findIndex((r) => r.key === key);
      if (i < 0) {
        return false;
      }
      storedRoles.splice(i, 1);
      return true;
    },
    assignmentsOf: async (_orgId, id) => assignments.filter((a) => a.orgUserId === id),
    assignmentsOfMany: async (_orgId, ids) => {
      const out = new Map<string, AssignmentRow[]>();
      for (const a of assignments.filter((x) => ids.includes(x.orgUserId))) {
        out.set(a.orgUserId, [...(out.get(a.orgUserId) ?? []), toRow(a)]);
      }
      return out;
    },
    holdersOf: async (_orgId, keys, contentId) => [
      ...new Set(
        assignments
          .filter(
            (a) =>
              keys.includes(a.roleKey) &&
              orgUsers.get(a.orgUserId)?.status === 'active' &&
              (a.contentId === null || (contentId !== undefined && a.contentId === contentId)),
          )
          .map((a) => a.orgUserId),
      ),
    ],
    setOrgRole: async (orgId, id, roleKey, assignedBy) => {
      const i = assignments.findIndex((a) => a.orgUserId === id && a.contentId === null);
      if (i >= 0) {
        assignments.splice(i, 1);
      }
      if (roleKey) {
        if (
          roleKey === OWNER_KEY &&
          assignments.some((a) => a.orgId === orgId && a.roleKey === OWNER_KEY)
        ) {
          throw new ConflictError('an owner row already exists');
        }
        assignments.push({
          id: next('ras'),
          orgId,
          orgUserId: id,
          roleKey,
          contentId: null,
          contentType: null,
          assignedBy,
          createdAt: now,
        });
      }
    },
    setItemRole: async (orgId, id, contentId, contentType, roleKey, assignedBy) => {
      const i = assignments.findIndex((a) => a.orgUserId === id && a.contentId === contentId);
      if (i >= 0) {
        assignments.splice(i, 1);
      }
      assignments.push({
        id: next('ras'),
        orgId,
        orgUserId: id,
        roleKey,
        contentId,
        contentType,
        assignedBy,
        createdAt: now,
      });
    },
    removeItemRole: async (_orgId, id, contentId) => {
      const i = assignments.findIndex((a) => a.orgUserId === id && a.contentId === contentId);
      if (i < 0) {
        return null;
      }
      return assignments.splice(i, 1)[0]!;
    },
    pendingInviteEmails: async (orgId, key) => [
      ...new Set(
        [...invites.values()]
          .filter((i) => i.orgId === orgId && i.roleKey === key && i.status === 'pending')
          .map((i) => i.email.toLowerCase()),
      ),
    ],
    countHolders: async (orgId, key, level, invitees) => {
      const holders = new Set(
        assignments
          .filter(
            (a) =>
              a.roleKey === key &&
              (level === undefined ||
                (level === 'org' ? a.contentId === null : a.contentType === level)),
          )
          .map((a) => a.orgUserId),
      );
      if (level === undefined || level === 'org') {
        for (const invite of invites.values()) {
          if (invite.orgId !== orgId || invite.roleKey !== key || invite.status !== 'pending') {
            continue;
          }
          const email = invite.email.toLowerCase();
          const known = invitees.find((invitee) => invitee.email === email);
          const orgUser = known
            ? [...orgUsers.values()].find((ou) => ou.orgId === orgId && ou.userId === known.userId)
            : undefined;
          holders.add(orgUser?.id ?? `invite:${email}`);
        }
      }
      return holders.size;
    },
    ownerOrgUserId: async () => assignments.find((a) => a.roleKey === OWNER_KEY)?.orgUserId ?? null,
    roleKeyUsage: async () => {
      const out = new Map<
        string,
        { orgId: string; roleKey: string; level: string; count: number; stored: boolean }
      >();
      for (const a of assignments) {
        const level = a.contentType ?? 'org';
        const k = `${a.orgId}|${a.roleKey}|${level}`;
        const row = out.get(k) ?? {
          orgId: a.orgId,
          roleKey: a.roleKey,
          level,
          count: 0,
          stored: storedRoles.some((r) => r.key === a.roleKey),
        };
        row.count++;
        out.set(k, row);
      }
      return [...out.values()];
    },
    lock: async () => {},
  };
  const roles = repo;

  const identity = {
    displayNames: async (userIds: string[]) =>
      Object.fromEntries(
        userIds.flatMap((id) => {
          const p = people.get(id);
          const name = displayName(p ?? {});
          return name ? [[id, name]] : [];
        }),
      ),
    getUserById: async (id: string) => people.get(id) ?? null,
    getUserByExternalId: async (id: string) =>
      [...people.values()].find((p) => p.externalId === id) ?? null,
    getUserByEmail: async (email: string) =>
      [...people.values()].find((p) => p.email === email) ?? null,
    createUser: async (input: { email: string; firstName?: string; lastName?: string }) => {
      const p: Person = {
        id: next('usr'),
        email: input.email,
        externalId: null,
        firstName: input.firstName ?? null,
        lastName: input.lastName ?? null,
      };
      people.set(p.id, p);
      return p;
    },
  } as unknown as IdentityService;

  const orgAdmin = {
    createOrganization: vi.fn(async (_headers: unknown, input: { name: string; slug: string }) => {
      const org: Organization = await service.provisionOrganization({ ownerId: 'usr_x', ...input });
      return {
        id: org.id,
        name: org.name,
        slug: org.slug,
        createdAt: new Date(org.createdAt.getTime() + 6),
      };
    }),
    createOrganizationFor: vi.fn(
      async (ownerExternalId: string, input: { name: string; slug: string }) => {
        const owner = [...people.values()].find((p) => p.externalId === ownerExternalId)!;
        const org: Organization = await service.provisionOrganization({
          ownerId: owner.id,
          ...input,
        });
        return { id: org.id, name: org.name, slug: org.slug, createdAt: org.createdAt };
      },
    ),
    setActiveOrganization: vi.fn(),
    deleteOrganization: vi.fn(),
    updateOrganization: vi.fn(async () => {}),
    grantMembership: vi.fn(async () => {}),
    setMembershipOwner: vi.fn(async () => {}),
    removeMembership: vi.fn(async () => {}),
  } satisfies OrgAdmin;
  const keys: (StoredApiKey & { orgId: string; userExternalId: string })[] = [];
  const apiKeys = {
    list: vi.fn(async (orgId: string, userExternalId: string) =>
      keys.filter((k) => k.orgId === orgId && k.userExternalId === userExternalId),
    ),
    create: vi.fn(
      async (
        orgId: string,
        userExternalId: string,
        input: { name: string; roleKey: string; expiresInDays?: number | undefined },
      ) => {
        const key: StoredApiKey = {
          id: `key_${keys.length + 1}`,
          name: input.name,
          start: 'hlms_a',
          roleKey: input.roleKey,
          createdAt: now,
          lastUsedAt: null,
          expiresAt:
            input.expiresInDays === undefined
              ? null
              : new Date(now.getTime() + input.expiresInDays * 86_400_000),
        };
        keys.push({ ...key, orgId, userExternalId });
        return { ...key, key: 'secret' };
      },
    ),
    countWithRole: vi.fn(
      async (orgId: string, roleKey: string) =>
        keys.filter((k) => k.orgId === orgId && k.roleKey === roleKey).length,
    ),
    revoke: vi.fn(async () => {}),
    listConnectedApps: vi.fn(async () => []),
    revokeConnectedApp: vi.fn(async () => {}),
    revokeAllFor: vi.fn(async () => {}),
  } satisfies ApiKeys;
  const accounts = {
    createAccount: vi.fn(async (input: PlatformAccount) => {
      const p: Person = {
        id: next('usr'),
        email: input.email,
        externalId: '',
        firstName: input.name,
        lastName: null,
      };
      p.externalId = p.id;
      people.set(p.id, p);
      return { externalId: p.id };
    }),
  } satisfies Accounts;
  const tx = { open: false };
  const escapes: string[] = [];
  const uow: OrganizationsUnitOfWork = {
    run: async (fn) => {
      tx.open = true;
      const saved = {
        orgs: new Map(orgs),
        orgUsers: new Map(orgUsers),
        invites: new Map(invites),
        apps: new Map(apps),
        settings: new Map(settings),
        assignments: [...assignments],
      };
      const pending: NewDomainEvent[] = [];
      try {
        const result = await fn({
          organizations: repo,
          outbox: {
            append: async (e) => {
              pending.push(...e);
              if (e.some((event) => failAppendTypes.includes(event.type))) {
                throw new Error('outbox failed');
              }
            },
          },
        });
        events.push(...pending);
        return result;
      } catch (err) {
        const restore = <K, V>(target: Map<K, V>, from: Map<K, V>) => {
          target.clear();
          from.forEach((value, key) => target.set(key, value));
        };
        restore(orgs, saved.orgs);
        restore(orgUsers, saved.orgUsers);
        restore(invites, saved.invites);
        restore(apps, saved.apps);
        restore(settings, saved.settings);
        assignments.splice(0, assignments.length, ...saved.assignments);
        throw err;
      } finally {
        tx.open = false;
      }
    },
  };
  const guardedPeople = new Proxy(identity, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver) as unknown;
      if (typeof value !== 'function') {
        return value;
      }
      return (...args: unknown[]) => {
        if (tx.open) {
          escapes.push(`people.${String(key)}`);
        }
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  const send = vi.fn(async () => {});
  const images = { syncPublicImages: vi.fn(async () => {}) };
  const videos = {
    libraryVideos: vi.fn<LibraryVideos['libraryVideos']>(async () => []),
    scheduleVideoRemoval: vi.fn<LibraryVideos['scheduleVideoRemoval']>(async () => {}),
  };
  const sessions = {
    stampActiveOrganization: vi.fn(async () => true),
    confirmEmail: vi.fn(async () => {}),
  };
  const service: OrganizationServiceImpl = new OrganizationServiceImpl({
    repo,
    apps: new OrgApps({ repo, uow, reservedDomains: ['https://admin.platform.test'] }),
    people: guardedPeople,
    content: () => ({
      contentTypeOf: async (_orgId, id) => content.get(id) ?? null,
    }),
    images,
    videos,
    uow,
    orgAdmin: () => orgAdmin,
    sessions: () => sessions,
    apiKeys: () => apiKeys,
    accounts: () => accounts,
    grants: () => ({ holdsAnyGrant: async (_o, id) => holdsGrant.has(id) }),
    mailer: { send },
    inviteUrls: { adminAppUrl: 'https://admin.test' },
    ...serviceOpts,
  });

  async function person(
    name: string,
    opts: { status?: OrgUser['status']; account?: boolean } = {},
  ) {
    const p: Person = {
      id: next('usr'),
      email: `${name.toLowerCase()}@example.com`,
      externalId: opts.account === false ? null : `ba_${name.toLowerCase()}`,
      firstName: name,
      lastName: null,
    };
    people.set(p.id, p);
    const u = await repo.createOrgUser({
      orgId: ORG,
      userId: p.id,
      status: opts.status ?? 'active',
    });
    return { person: p, orgUser: u };
  }

  async function actor(orgUserId: string): Promise<Actor> {
    const a = await service.actorFor(ORG, orgUserId);
    if (!a) {
      throw new Error('no actor');
    }
    return a;
  }

  const findByEmail = (email: string) =>
    [...orgUsers.values()].find((u) => people.get(u.userId)?.email === email)!;

  return {
    service,
    escapes,
    repo,
    roles,
    orgs,
    assignments,
    storedRoles,
    invites,
    orgUsers,
    people,
    images,
    videos,
    sessions,
    events,
    orgAdmin,
    apiKeys,
    keys,
    accounts,
    send,
    apps,
    settings,
    holdsGrant,
    person,
    actor,
    findByEmail,
  };
}

type World = ReturnType<typeof store>;

async function world(opts: Parameters<typeof store>[0] = {}) {
  const w = store(opts);
  await w.repo.create({ id: ORG, name: 'Spanish in 90 Days', slug: 'spanish', createdBy: 'usr_0' });
  await w.repo.createApp(LEARN);
  await w.repo.createApp(CLUB);
  const sarah = await w.person('Sarah');
  await w.roles.setOrgRole(ORG, sarah.orgUser.id, 'owner', 'system');
  const liam = await w.person('Liam');
  await w.roles.setOrgRole(ORG, liam.orgUser.id, 'admin', 'system');
  const james = await w.person('James');
  const emma = await w.person('Emma');
  const oliver = await w.person('Oliver');
  return { w, sarah, liam, james, emma, oliver };
}

async function roleWith(w: World, owner: Actor, name: string, held: Permission[]) {
  const key = await w.service.createRole(
    {
      base: 'admin',
      name,
      levels: ['org'],
      permissions: Object.fromEntries(ALL_PERMISSIONS.map((p) => [p, held.includes(p)])),
    },
    owner,
  );
  return { key };
}

let s: Awaited<ReturnType<typeof world>>;
let w: World;
beforeEach(async () => {
  s = await world();
  w = s.w;
});

const HEADERS = { cookie: 'session=1' };

describe('displayNames', () => {
  it('names active org users and leaves out invited and unknown people', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    await w.service.createInvite(
      { email: 'ivy@example.com', firstName: 'Ivy', lastName: 'Moss', sendEmail: false },
      owner,
      s.sarah.person.id,
    );
    const ivy = w.findByEmail('ivy@example.com');

    const names = await w.service.displayNames(ORG, [s.james.orgUser.id, ivy!.id, 'ou_missing']);

    expect(Object.keys(names)).toEqual([s.james.orgUser.id]);
    expect(names[s.james.orgUser.id]).toBeTruthy();
  });
});

describe('deleteOrganization', () => {
  const VIDEOS = [
    { host: 'mux', key: 'upl_1' },
    { host: 'storage', key: `org/${ORG}/video/asset_1/lesson-1.mp4` },
  ];

  it('reads the library videos before the row goes and hands them over once it is gone', async () => {
    const steps: string[] = [];
    const deletedEvents = () => w.events.filter((e) => e.type === 'organization.deleted').length;
    w.videos.libraryVideos.mockImplementation(async (orgId) => {
      steps.push(`read ${orgId}, org there: ${w.orgs.has(ORG)}`);
      return VIDEOS;
    });
    w.videos.scheduleVideoRemoval.mockImplementation(async (orgId) => {
      steps.push(`remove ${orgId}, org there: ${w.orgs.has(ORG)}, saved: ${deletedEvents()}`);
    });

    expect((await w.service.deleteOrganization(ORG)).id).toBe(ORG);

    expect(steps).toEqual([
      `read ${ORG}, org there: true`,
      `remove ${ORG}, org there: false, saved: 1`,
    ]);
    expect(w.videos.scheduleVideoRemoval.mock.calls).toEqual([[ORG, VIDEOS]]);
  });

  it('removes no video when the organization is not deleted', async () => {
    const failing = await world({ failAppendTypes: ['organization.deleted'] });
    failing.w.videos.libraryVideos.mockResolvedValue(VIDEOS);

    await expect(failing.w.service.deleteOrganization(ORG)).rejects.toThrow('outbox failed');

    expect(failing.w.orgs.has(ORG)).toBe(true);
    expect(failing.w.videos.scheduleVideoRemoval).not.toHaveBeenCalled();
  });

  it('deletes nothing when the videos cannot be read', async () => {
    w.videos.libraryVideos.mockRejectedValue(new Error('connection terminated'));

    await expect(w.service.deleteOrganization(ORG)).rejects.toThrow('connection terminated');

    expect(w.orgs.has(ORG)).toBe(true);
  });
});

describe('provisionOrganization', () => {
  it('makes the creator an active org user holding the owner row', async () => {
    const fresh = store();
    const org = await fresh.service.provisionOrganization({
      ownerId: 'usr_x',
      name: 'New',
      slug: 'new',
    });
    const owner = [...fresh.orgUsers.values()].find((u) => u.orgId === org.id)!;
    expect(owner.status).toBe('active');
    expect(fresh.assignments).toEqual([
      expect.objectContaining({ orgUserId: owner.id, roleKey: 'owner', contentId: null }),
    ]);
    const actor = await fresh.service.actorFor(org.id, owner.id);
    expect(actor?.permissions.isOwner()).toBe(true);
  });
});

describe('actorFor', () => {
  it('builds the actor from the org role and the item roles', async () => {
    await w.roles.setItemRole(ORG, s.james.orgUser.id, 'crs_1', 'course', 'instructor', 'system');
    const james = await w.actor(s.james.orgUser.id);
    expect(james.permissions.has('courses:write', 'crs_1')).toBe(true);
    expect(james.permissions.has('courses:write', 'crs_2')).toBe(false);
    expect(james.permissions.roleOn().key).toBe('member');
  });

  it('answers null for an invited org user', async () => {
    const invited = await w.person('Ivy', { status: 'invited' });
    expect(await w.service.actorFor(ORG, invited.orgUser.id)).toBeNull();
  });
});

describe('resolveCaller', () => {
  const externalOf = () => [...w.orgs.values()].find((o) => o.id === ORG)!.externalId!;
  const authIdOf = (userId: string) => w.people.get(userId)!.externalId!;

  it('resolves the org, the user, the org user and the actor in one read', async () => {
    const callerFacts = vi.spyOn(w.roles, 'callerFacts');
    const caller = await w.service.resolveCaller(externalOf(), authIdOf(s.james.orgUser.userId));
    expect(callerFacts).toHaveBeenCalledTimes(1);
    expect(caller).toMatchObject({
      orgId: ORG,
      userId: s.james.orgUser.userId,
      orgUserId: s.james.orgUser.id,
    });
    expect(caller?.actor?.permissions.roleOn().key).toBe('member');
  });

  it('applies token scopes to the actor', async () => {
    const caller = await w.service.resolveCaller(externalOf(), authIdOf(s.sarah.orgUser.userId), {
      scopes: ['people:read'],
    });
    expect(caller?.actor?.permissions.has('people:read')).toBe(true);
    expect(caller?.actor?.permissions.has('people:write')).toBe(false);
  });

  it('answers no actor for an invited org user, no org user for a stranger, and null for an unknown org', async () => {
    const invited = await w.person('Ivy', { status: 'invited' });
    await expect(
      w.service.resolveCaller(externalOf(), authIdOf(invited.orgUser.userId)),
    ).resolves.toMatchObject({ orgUserId: invited.orgUser.id, actor: null });
    await expect(w.service.resolveCaller(externalOf(), 'usr_stranger')).resolves.toMatchObject({
      orgId: ORG,
      userId: null,
      orgUserId: null,
      actor: null,
    });
    await expect(w.service.resolveCaller('org_missing', 'usr_any')).resolves.toBeNull();
  });

  it("applies a role's rename and permission change to every holder", async () => {
    await w.roles.setOrgRole(ORG, s.james.orgUser.id, 'instructor', 'system');
    await w.service.updateRole(
      'instructor',
      { name: 'Tutor', permissions: { 'courses:delete': true } },
      await w.actor(s.sarah.orgUser.id),
    );
    const james = await w.actor(s.james.orgUser.id);
    expect(james.permissions.roleOn().name).toBe('Tutor');
    expect(james.permissions.has('courses:delete', 'crs_2')).toBe(true);
  });
});

describe('holders', () => {
  it('lists the active people who hold a permission on an item', async () => {
    await w.roles.setItemRole(ORG, s.emma.orgUser.id, 'cmy_1', 'community', 'moderator', 'system');
    const holders = await w.service.holders(ORG, 'communities:moderate', 'cmy_1');
    expect(holders.sort()).toEqual(
      [s.sarah.orgUser.id, s.liam.orgUser.id, s.emma.orgUser.id].sort(),
    );
    expect(await w.service.holders(ORG, 'communities:moderate')).not.toContain(s.emma.orgUser.id);
  });
});

describe('roles', () => {
  it('renames with roles:write alone and stores only the name', async () => {
    await w.service.updateRole('instructor', { name: 'Tutor' }, await w.actor(s.liam.orgUser.id));
    expect(w.storedRoles).toEqual([
      expect.objectContaining({ key: 'instructor', name: 'Tutor', permissions: {}, levels: null }),
    ]);
  });

  it('refuses a name the org already uses, in any case', async () => {
    await expect(
      w.service.updateRole('moderator', { name: 'instructor' }, await w.actor(s.liam.orgUser.id)),
    ).rejects.toBeInstanceOf(OrganizationRuleError);
  });

  it('refuses a change that adds or removes a permission the editor lacks', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    const editor = await roleWith(w, owner, 'Role editor', ['roles:read', 'roles:write']);
    await w.service.setOrgRole(s.emma.orgUser.id, editor.key, owner);
    const emma = await w.actor(s.emma.orgUser.id);
    await expect(
      w.service.updateRole('moderator', { permissions: { 'people:write': true } }, emma),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      w.service.updateRole('instructor', { permissions: { 'courses:write': false } }, emma),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(w.service.resetRole('instructor', emma)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('lets Owner and Member be renamed only', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    await expect(
      w.service.updateRole('member', { permissions: { 'courses:read': true } }, owner),
    ).rejects.toBeInstanceOf(OrganizationRuleError);
    await expect(
      w.service.updateRole('owner', { levels: ['org', 'course'] }, owner),
    ).rejects.toBeInstanceOf(OrganizationRuleError);
    await w.service.updateRole('member', { name: 'Client' }, owner);
    expect(w.storedRoles.find((role) => role.key === 'member')).toMatchObject({ name: 'Client' });
  });

  it("refuses a permission that doesn't fit the levels, and removing a level in use", async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    await expect(
      w.service.updateRole(
        'instructor',
        { levels: ['course'], permissions: { 'people:write': true } },
        owner,
      ),
    ).rejects.toBeInstanceOf(OrganizationRuleError);
    await w.roles.setItemRole(ORG, s.james.orgUser.id, 'crs_1', 'course', 'instructor', 'system');
    await expect(
      w.service.updateRole('instructor', { levels: ['org'] }, owner),
    ).rejects.toBeInstanceOf(OrganizationRuleError);
  });

  it('adds a role from a base and refuses deleting it while held', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    const ta = await w.service.createRole(
      {
        base: 'instructor',
        name: 'Teaching assistant',
        levels: ['course'],
        permissions: { 'courses:write': false },
      },
      owner,
    );
    expect(ta).toMatch(/^role_/);
    expect(w.storedRoles.find((r) => r.key === ta)).toMatchObject({
      base: 'instructor',
      levels: ['course'],
      permissions: { 'courses:write': false },
    });
    await w.service.assignRole(s.james.orgUser.id, 'crs_1', ta, owner);
    await expect(w.service.deleteRole(ta, owner)).rejects.toThrow(/held by 1 person/);
    await w.service.unassignRole(s.james.orgUser.id, 'crs_1', owner);
    await w.service.deleteRole(ta, owner);
    expect(w.storedRoles.some((r) => r.key === ta)).toBe(false);
  });

  it('refuses deleting a role that a pending invite carries', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    const coach = await w.service.createRole(
      { base: 'instructor', name: 'Coach', levels: ['org'] },
      owner,
    );
    await w.service.createInvite(
      { email: 'ivy@example.com', roleKey: coach, sendEmail: false },
      owner,
      s.sarah.person.id,
    );
    const ivy = w.findByEmail('ivy@example.com');
    expect(w.assignments.some((a) => a.roleKey === coach)).toBe(false);
    const refusal = w.service.deleteRole(coach, owner);
    await expect(refusal).rejects.toBeInstanceOf(OrganizationRuleError);
    await expect(refusal).rejects.toThrow(/held by 1 person/);
    expect(w.storedRoles.some((r) => r.key === coach)).toBe(true);
    await w.service.cancelInvite(ivy.id, owner);
    await w.service.deleteRole(coach, owner);
    expect(w.storedRoles.some((r) => r.key === coach)).toBe(false);
  });

  it('counts a person once when they hold the role on an item and on a pending invite', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    const coach = await w.service.createRole(
      { base: 'instructor', name: 'Coach', levels: ['org', 'course'] },
      owner,
    );
    await w.service.assignRole(s.james.orgUser.id, 'crs_1', coach, owner);
    await w.service.createInvite(
      { email: 'james@example.com', roleKey: coach, sendEmail: false },
      owner,
      s.sarah.person.id,
    );
    await w.service.createInvite(
      { email: 'ivy@example.com', roleKey: coach, sendEmail: false },
      owner,
      s.sarah.person.id,
    );
    w.escapes.length = 0;
    await expect(w.service.deleteRole(coach, owner)).rejects.toThrow(/held by 2 people/);
    expect(w.escapes).toEqual([]);
    await w.service.cancelInvite(w.findByEmail('ivy@example.com').id, owner);
    await expect(w.service.deleteRole(coach, owner)).rejects.toThrow(/held by 1 person/);
    await w.service.unassignRole(s.james.orgUser.id, 'crs_1', owner);
    await expect(w.service.deleteRole(coach, owner)).rejects.toThrow(/held by 1 person/);
    await w.service.cancelInvite(s.james.orgUser.id, owner);
    await w.service.deleteRole(coach, owner);
    expect(w.storedRoles.some((r) => r.key === coach)).toBe(false);
  });

  it('refuses removing the org level while a pending invite carries the role', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    const coach = await w.service.createRole(
      { base: 'instructor', name: 'Coach', levels: ['org', 'course'] },
      owner,
    );
    await w.service.createInvite(
      { email: 'ivy@example.com', roleKey: coach, sendEmail: false },
      owner,
      s.sarah.person.id,
    );
    w.escapes.length = 0;
    const refusal = w.service.updateRole(coach, { levels: ['course'] }, owner);
    await expect(refusal).rejects.toBeInstanceOf(OrganizationRuleError);
    await expect(refusal).rejects.toThrow(/given on the organization/);
    expect(w.escapes).toEqual([]);
    await w.service.cancelInvite(w.findByEmail('ivy@example.com').id, owner);
    await w.service.updateRole(coach, { levels: ['course'] }, owner);
    expect(w.storedRoles.find((r) => r.key === coach)?.levels).toEqual(['course']);
  });

  it('refuses deleting a deployment role, and resets one', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    await expect(w.service.deleteRole('instructor', owner)).rejects.toBeInstanceOf(
      OrganizationRuleError,
    );
    await w.service.updateRole('instructor', { name: 'Tutor' }, owner);
    await w.service.resetRole('instructor', owner);
    expect(w.storedRoles).toEqual([]);
  });
});

describe('giving roles', () => {
  it('gives Instructor on a course and refuses it on a community', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    await w.service.assignRole(s.james.orgUser.id, 'crs_1', 'instructor', owner);
    await expect(
      w.service.assignRole(s.emma.orgUser.id, 'cmy_1', 'instructor', owner),
    ).rejects.toBeInstanceOf(OrganizationRuleError);
    await expect(
      w.service.assignRole(s.james.orgUser.id, 'crs_2', 'moderator', owner),
    ).rejects.toBeInstanceOf(OrganizationRuleError);
    expect(w.events.map((e) => e.type)).toContain('organization.role.assigned');
  });

  it('refuses giving or removing more than you hold, where you hold it', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    await w.service.assignRole(s.james.orgUser.id, 'crs_1', 'instructor', owner);
    const manager = await roleWith(w, owner, 'People manager', ['people:read', 'people:write']);
    await w.service.setOrgRole(s.emma.orgUser.id, manager.key, owner);
    const emma = await w.actor(s.emma.orgUser.id);
    await expect(w.service.setOrgRole(s.oliver.orgUser.id, 'admin', emma)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(w.service.unassignRole(s.james.orgUser.id, 'crs_1', emma)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(
      w.service.setOrgRole(s.oliver.orgUser.id, 'member', emma),
    ).resolves.toBeUndefined();
  });

  it("refuses changing your own roles, the owner's row and giving ownership", async () => {
    const liam = await w.actor(s.liam.orgUser.id);
    await expect(w.service.setOrgRole(s.liam.orgUser.id, 'member', liam)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(w.service.setOrgRole(s.sarah.orgUser.id, 'member', liam)).rejects.toBeInstanceOf(
      OrganizationRuleError,
    );
    await expect(w.service.setOrgRole(s.james.orgUser.id, 'owner', liam)).rejects.toBeInstanceOf(
      OrganizationRuleError,
    );
  });

  it('deletes the org row when the org role becomes Member', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    await w.service.setOrgRole(s.james.orgUser.id, 'instructor', owner);
    await w.service.setOrgRole(s.james.orgUser.id, 'member', owner);
    expect(w.assignments.filter((a) => a.orgUserId === s.james.orgUser.id)).toEqual([]);
  });

  it("updates an invited person's invite rather than their assignments", async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    await w.service.createInvite(
      { email: 'ivy@example.com', roleKey: 'member', sendEmail: false },
      owner,
      s.sarah.person.id,
    );
    const ivy = w.findByEmail('ivy@example.com');
    w.escapes.length = 0;
    await w.service.setOrgRole(ivy.id, 'instructor', owner);
    expect(w.escapes).toEqual([]);
    expect([...w.invites.values()][0]!.roleKey).toBe('instructor');
    expect(w.assignments.some((a) => a.orgUserId === ivy.id)).toBe(false);
  });
});

describe('removePerson', () => {
  it('removes a person, then their membership and their keys', async () => {
    await w.service.removePerson(s.oliver.orgUser.id, await w.actor(s.liam.orgUser.id));
    expect(w.orgUsers.has(s.oliver.orgUser.id)).toBe(false);
    expect(w.orgAdmin.removeMembership).toHaveBeenCalledWith(ORG, 'ba_oliver');
    expect(w.apiKeys.revokeAllFor).toHaveBeenCalledWith(ORG, 'ba_oliver');
    expect(w.images.syncPublicImages).toHaveBeenCalledWith(ORG, s.oliver.orgUser.id, []);
  });

  it('refuses removing the owner, even for an Admin', async () => {
    await expect(
      w.service.removePerson(s.sarah.orgUser.id, await w.actor(s.liam.orgUser.id)),
    ).rejects.toBeInstanceOf(OrganizationRuleError);
  });

  it('refuses removing someone who holds more than you', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    const remover = await roleWith(w, owner, 'Remover', ['people:read', 'people:delete']);
    await w.service.setOrgRole(s.emma.orgUser.id, remover.key, owner);
    await w.service.assignRole(s.james.orgUser.id, 'crs_1', 'instructor', owner);
    const emma = await w.actor(s.emma.orgUser.id);
    await expect(w.service.removePerson(s.james.orgUser.id, emma)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(w.service.removePerson(s.oliver.orgUser.id, emma)).resolves.toBeUndefined();
  });

  it('cancels their pending invite and emits organization.invite.canceled with the removal', async () => {
    const liam = await w.actor(s.liam.orgUser.id);
    await w.service.createInvite({ email: 'ivy@example.com' }, liam, s.liam.person.id);
    const ivy = w.findByEmail('ivy@example.com');
    w.events.length = 0;

    await w.service.removePerson(ivy.id, liam);

    expect([...w.invites.values()].map((invite) => invite.status)).toEqual(['canceled']);
    expect(w.events.map((event) => event.type)).toEqual([
      'organization.invite.canceled',
      'organization.user.deleted',
      'organization.student.deleted',
    ]);
    expect(w.events[0]).toMatchObject({
      data: { email: 'ivy@example.com', status: 'canceled' },
      metadata: { actorId: liam.id },
    });
  });

  it('keeps the person and their invite when the removal event cannot be saved', async () => {
    const t = await world({ failAppendTypes: ['organization.user.deleted'] });
    const liam = await t.w.actor(t.liam.orgUser.id);
    await t.w.service.createInvite({ email: 'ivy@example.com' }, liam, t.liam.person.id);
    const ivy = t.w.findByEmail('ivy@example.com');
    const before = t.w.events.length;

    await expect(t.w.service.removePerson(ivy.id, liam)).rejects.toThrow('outbox failed');

    expect(t.w.orgUsers.has(ivy.id)).toBe(true);
    expect([...t.w.invites.values()].map((invite) => invite.status)).toEqual(['pending']);
    expect(t.w.events).toHaveLength(before);
    expect(t.w.orgAdmin.removeMembership).not.toHaveBeenCalled();
  });
});

describe('transferOwnership', () => {
  it("moves the owner row, replaces the new owner's org row and gives the previous owner a role", async () => {
    await w.roles.setOrgRole(ORG, s.james.orgUser.id, 'instructor', 'system');
    await w.service.transferOwnership(
      { newOwnerOrgUserId: s.james.orgUser.id, previousOwnerRoleKey: 'admin' },
      await w.actor(s.sarah.orgUser.id),
    );
    const rows = (id: string) =>
      w.assignments.filter((a) => a.orgUserId === id).map((a) => a.roleKey);
    expect(rows(s.james.orgUser.id)).toEqual(['owner']);
    expect(rows(s.sarah.orgUser.id)).toEqual(['admin']);
    expect(w.orgAdmin.setMembershipOwner).toHaveBeenCalledWith(ORG, 'ba_james', true);
    expect(w.orgAdmin.setMembershipOwner).toHaveBeenCalledWith(ORG, 'ba_sarah', false);
  });

  it('refuses anyone but the owner, and the owner through a token', async () => {
    await expect(
      w.service.transferOwnership(
        { newOwnerOrgUserId: s.james.orgUser.id },
        await w.actor(s.liam.orgUser.id),
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const key = await w.service.actorFor(ORG, s.sarah.orgUser.id, { roleKey: 'owner' });
    await expect(
      w.service.transferOwnership({ newOwnerOrgUserId: s.james.orgUser.id }, key!),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('refuses an invited new owner', async () => {
    const ivy = await w.person('Ivy', { status: 'invited' });
    await expect(
      w.service.transferOwnership(
        { newOwnerOrgUserId: ivy.orgUser.id },
        await w.actor(s.sarah.orgUser.id),
      ),
    ).rejects.toBeInstanceOf(OrganizationRuleError);
  });

  it('keeps the creator and does not name the previous owner as owner', async () => {
    await w.service.transferOwnership(
      { newOwnerOrgUserId: s.james.orgUser.id },
      await w.actor(s.sarah.orgUser.id),
    );
    const org = (await w.repo.findById(ORG))!;
    expect(org.createdBy).toBe('usr_0');
    expect(org).not.toHaveProperty('ownerId');
    await w.service.updateOrganization(
      { name: 'Spanish After' },
      await w.actor(s.james.orgUser.id),
    );
    const updated = w.events.filter((event) => event.type === 'organization.updated');
    expect(updated).toHaveLength(1);
    expect(updated[0]!.data).toMatchObject({ createdBy: 'usr_0', name: 'Spanish After' });
    expect(updated[0]!.data).not.toHaveProperty('ownerId');
    const published = organizationEvents.organizationUpdated.publicData.parse(updated[0]!.data);
    expect(published).not.toHaveProperty('ownerId');
    expect(published).not.toHaveProperty('createdBy');
    const sarah = await w.actor(s.sarah.orgUser.id);
    expect(sarah.permissions.isOwner()).toBe(false);
    expect((await w.actor(s.james.orgUser.id)).permissions.isOwner()).toBe(true);
  });
});

describe('invites', () => {
  it('resends an invite with organization.invite.updated, naming the resender as inviter', async () => {
    await w.service.createInvite(
      { email: 'ivy@example.com' },
      await w.actor(s.sarah.orgUser.id),
      s.sarah.person.id,
    );
    const before = [...w.invites.values()][0]!;
    w.events.length = 0;
    const liam = await w.actor(s.liam.orgUser.id);

    await w.service.resendInvite(w.findByEmail('ivy@example.com').id, liam, s.liam.person.id);

    const after = [...w.invites.values()][0]!;
    expect(after.tokenHash).not.toBe(before.tokenHash);
    expect(w.events).toEqual([
      expect.objectContaining({
        type: 'organization.invite.updated',
        data: expect.objectContaining({ id: before.id, invitedBy: s.liam.person.id }),
        metadata: { actorId: liam.id },
      }),
    ]);
  });

  it('keeps the old link and sends nothing when the resend event cannot be saved', async () => {
    const t = await world({ failAppendTypes: ['organization.invite.updated'] });
    const sarah = await t.w.actor(t.sarah.orgUser.id);
    await t.w.service.createInvite({ email: 'ivy@example.com' }, sarah, t.sarah.person.id);
    const before = [...t.w.invites.values()][0]!;
    t.w.send.mockClear();

    await expect(
      t.w.service.resendInvite(
        t.w.findByEmail('ivy@example.com').id,
        await t.w.actor(t.liam.orgUser.id),
        t.liam.person.id,
      ),
    ).rejects.toThrow('outbox failed');

    expect([...t.w.invites.values()][0]).toEqual(before);
    expect(t.w.send).not.toHaveBeenCalled();
  });

  it("links a Member invite to the domain the invite names, when it is one of the organization's apps", async () => {
    await w.service.createInvite(
      { email: 'ivy@example.com', domain: 'https://club.test' },
      await w.actor(s.liam.orgUser.id),
      s.liam.person.id,
    );
    expect(w.send).toHaveBeenCalledWith(
      { email: 'ivy@example.com', orgUserId: w.findByEmail('ivy@example.com').id },
      'studentInvite',
      expect.objectContaining({
        inviteUrl: expect.stringContaining('https://club.test/welcome?token='),
      }),
      ORG,
    );
    await w.service.resendInvite(
      w.findByEmail('ivy@example.com').id,
      await w.actor(s.liam.orgUser.id),
      s.liam.person.id,
      'https://learn.test',
    );
    expect(w.send).toHaveBeenLastCalledWith(
      { email: 'ivy@example.com', orgUserId: w.findByEmail('ivy@example.com').id },
      'studentInvite',
      expect.objectContaining({
        inviteUrl: expect.stringContaining('https://learn.test/welcome?token='),
      }),
      ORG,
    );
  });

  it('refuses an invite to a domain that is no app of the organization, and invites no one', async () => {
    await expect(
      w.service.createInvite(
        { email: 'ivy@example.com', domain: 'https://elsewhere.test' },
        await w.actor(s.liam.orgUser.id),
        s.liam.person.id,
      ),
    ).rejects.toBeInstanceOf(OrganizationRuleError);
    expect(w.findByEmail('ivy@example.com')).toBeUndefined();
    expect(w.send).not.toHaveBeenCalled();
  });

  describe('with no app that serves courses', () => {
    beforeEach(() => {
      w.apps.delete(LEARN.id);
    });

    it('refuses an emailed Member invite that names no domain, and invites no one', async () => {
      const liam = await w.actor(s.liam.orgUser.id);
      await expect(
        w.service.createInvite({ email: 'ivy@example.com' }, liam, s.liam.person.id),
      ).rejects.toBeInstanceOf(OrganizationRuleError);
      expect(w.findByEmail('ivy@example.com')).toBeUndefined();
      expect(w.send).not.toHaveBeenCalled();
    });

    it('says to create an app when the organization has none', async () => {
      const liam = await w.actor(s.liam.orgUser.id);
      const invite = () =>
        w.service.createInvite({ email: 'ivy@example.com' }, liam, s.liam.person.id);
      await expect(invite()).rejects.toThrow(/Name the domain the invite opens/);
      w.apps.clear();
      await expect(invite()).rejects.toThrow(/Create an app first/);
    });

    it('sends a Member invite to the domain it names', async () => {
      await w.service.createInvite(
        { email: 'ivy@example.com', domain: 'https://club.test' },
        await w.actor(s.liam.orgUser.id),
        s.liam.person.id,
      );
      expect(w.send).toHaveBeenCalledWith(
        { email: 'ivy@example.com', orgUserId: w.findByEmail('ivy@example.com').id },
        'studentInvite',
        expect.objectContaining({
          inviteUrl: expect.stringContaining('https://club.test/welcome?token='),
        }),
        ORG,
      );
    });

    it('creates a Member invite that is not emailed, and refuses to resend it without a domain', async () => {
      const liam = await w.actor(s.liam.orgUser.id);
      const invite = await w.service.createInvite(
        { email: 'ivy@example.com', sendEmail: false },
        liam,
        s.liam.person.id,
      );
      expect(invite.status).toBe('pending');
      await expect(
        w.service.resendInvite(invite.orgUserId, liam, s.liam.person.id),
      ).rejects.toBeInstanceOf(OrganizationRuleError);
      expect(w.send).not.toHaveBeenCalled();
    });

    it('sends an invite for a role with permissions to the admin app', async () => {
      await w.service.createInvite(
        { email: 'ivy@example.com', roleKey: 'admin' },
        await w.actor(s.sarah.orgUser.id),
        s.sarah.person.id,
      );
      expect(w.send).toHaveBeenCalledWith(
        { email: 'ivy@example.com', orgUserId: w.findByEmail('ivy@example.com').id },
        'memberInvite',
        expect.objectContaining({
          inviteUrl: expect.stringContaining('https://admin.test/invite?token='),
        }),
        ORG,
      );
    });
  });

  it('creates the invited person at once and links a Member invite to the learner portal', async () => {
    const invite = await w.service.createInvite(
      { email: 'ivy@example.com' },
      await w.actor(s.liam.orgUser.id),
      s.liam.person.id,
    );
    expect(invite.roleKey).toBe('member');
    expect(w.findByEmail('ivy@example.com').status).toBe('invited');
    expect(invite.orgUserId).toBe(w.findByEmail('ivy@example.com').id);
    expect(w.send).toHaveBeenCalledWith(
      { email: 'ivy@example.com', orgUserId: w.findByEmail('ivy@example.com').id },
      'studentInvite',
      expect.objectContaining({
        inviteUrl: expect.stringContaining('https://learn.test/welcome?token='),
      }),
      ORG,
    );
  });

  it('greets an invited student by the name they were invited with, on the invite and its resend', async () => {
    const liam = await w.actor(s.liam.orgUser.id);
    const invite = await w.service.createInvite(
      { email: 'ivy@example.com', firstName: 'Ivy', lastName: 'Hale' },
      liam,
      s.liam.person.id,
    );
    expect(w.send).toHaveBeenLastCalledWith(
      expect.anything(),
      'studentInvite',
      expect.objectContaining({ studentName: 'Ivy Hale' }),
      ORG,
    );
    await w.service.resendInvite(invite.orgUserId, liam, s.liam.person.id);
    expect(w.send).toHaveBeenLastCalledWith(
      expect.anything(),
      'studentInvite',
      expect.objectContaining({ studentName: 'Ivy Hale' }),
      ORG,
    );
  });

  it('keeps the name given on the invite on the invite, and no name when none is given', async () => {
    const liam = await w.actor(s.liam.orgUser.id);
    const named = await w.service.createInvite(
      { email: 'ivy@example.com', firstName: 'Ivy', lastName: 'Hale' },
      liam,
      s.liam.person.id,
    );
    expect(named).toMatchObject({ firstName: 'Ivy', lastName: 'Hale' });
    const unnamed = await w.service.createInvite(
      { email: 'noah@example.com' },
      liam,
      s.liam.person.id,
    );
    expect(unnamed).toMatchObject({ firstName: null, lastName: null });
  });

  it('keeps the name given on the invite for an existing account', async () => {
    const outsider = await w.person('Grace', { status: 'invited' });
    const invite = await w.service.createInvite(
      { email: outsider.person.email, firstName: 'Gracie', lastName: 'Lane' },
      await w.actor(s.liam.orgUser.id),
      s.liam.person.id,
    );
    expect(invite).toMatchObject({ firstName: 'Gracie', lastName: 'Lane' });
  });

  it('greets an invited student without a name when none is stored, never by the email address', async () => {
    await w.service.createInvite(
      { email: 'ivy@example.com' },
      await w.actor(s.liam.orgUser.id),
      s.liam.person.id,
    );
    expect(w.send).toHaveBeenLastCalledWith(
      expect.anything(),
      'studentInvite',
      expect.objectContaining({ studentName: null }),
      ORG,
    );
  });

  it("returns the person's org user, the same one when they are invited again", async () => {
    const liam = await w.actor(s.liam.orgUser.id);
    const first = await w.service.createInvite(
      { email: 'ivy@example.com', sendEmail: false },
      liam,
      s.liam.person.id,
    );
    const again = await w.service.createInvite(
      { email: 'ivy@example.com', sendEmail: false },
      liam,
      s.liam.person.id,
    );
    expect(first.orgUserId).toBe(w.findByEmail('ivy@example.com').id);
    expect(again.orgUserId).toBe(first.orgUserId);
  });

  it('names the role in a team invite and links to the admin app', async () => {
    await w.service.updateRole('instructor', { name: 'Tutor' }, await w.actor(s.sarah.orgUser.id));
    await w.service.createInvite(
      { email: 'ivy@example.com', roleKey: 'instructor' },
      await w.actor(s.liam.orgUser.id),
      s.liam.person.id,
    );
    expect(w.send).toHaveBeenCalledWith(
      { email: 'ivy@example.com', orgUserId: w.findByEmail('ivy@example.com').id },
      'memberInvite',
      expect.objectContaining({
        role: 'Tutor',
        inviteUrl: expect.stringContaining('https://admin.test/invite?'),
      }),
      ORG,
    );
  });

  it('refuses an owner invite and an invite to the owner', async () => {
    const liam = await w.actor(s.liam.orgUser.id);
    await expect(
      w.service.createInvite(
        { email: 'ivy@example.com', roleKey: 'owner' },
        liam,
        s.liam.person.id,
      ),
    ).rejects.toBeInstanceOf(OrganizationRuleError);
    await expect(
      w.service.createInvite({ email: 'sarah@example.com' }, liam, s.liam.person.id),
    ).rejects.toBeInstanceOf(OrganizationRuleError);
  });

  it('accepts an invite, sets the invited role and grants a membership', async () => {
    const ivy = await w.person('Ivy', { status: 'invited' });
    await w.repo.upsertPendingInvite(ORG, {
      email: ivy.person.email,
      firstName: null,
      lastName: null,
      roleKey: 'instructor',
      invitedBy: s.liam.person.id,
      tokenHash: hashInviteToken('tok'),
      expiresAt: new Date(Date.now() + 60_000),
    });
    await w.service.acceptInvite(
      {
        token: 'tok',
        authUserId: ivy.person.externalId!,
        email: ivy.person.email,
      },
      HEADERS,
    );
    expect(w.orgUsers.get(ivy.orgUser.id)!.status).toBe('active');
    expect(w.sessions.stampActiveOrganization).toHaveBeenCalledWith(HEADERS, ORG);
    expect(w.sessions.confirmEmail).toHaveBeenCalledTimes(1);
    expect(
      w.assignments.filter((a) => a.orgUserId === ivy.orgUser.id).map((a) => a.roleKey),
    ).toEqual(['instructor']);
    expect(w.orgAdmin.grantMembership).toHaveBeenCalledWith(ORG, 'ba_ivy');
  });

  it('refuses an acceptance when the inviter no longer holds the role, and accepts it after a resend', async () => {
    const ivy = await w.person('Ivy', { status: 'invited' });
    await w.repo.upsertPendingInvite(ORG, {
      email: ivy.person.email,
      firstName: null,
      lastName: null,
      roleKey: 'instructor',
      invitedBy: s.james.person.id,
      tokenHash: hashInviteToken('tok'),
      expiresAt: new Date(Date.now() + 60_000),
    });
    await expect(
      w.service.acceptInvite(
        {
          token: 'tok',
          authUserId: ivy.person.externalId!,
          email: ivy.person.email,
        },
        HEADERS,
      ),
    ).rejects.toBeInstanceOf(InviteError);
    await w.service.resendInvite(
      ivy.orgUser.id,
      await w.actor(s.liam.orgUser.id),
      s.liam.person.id,
    );
    const invite = [...w.invites.values()][0]!;
    expect(invite.invitedBy).toBe(s.liam.person.id);
    await w.repo.setInviteToken(
      ORG,
      invite.id,
      hashInviteToken('tok2'),
      new Date(Date.now() + 60_000),
      s.liam.person.id,
    );
    await w.service.acceptInvite(
      {
        token: 'tok2',
        authUserId: ivy.person.externalId!,
        email: ivy.person.email,
      },
      HEADERS,
    );
    expect(w.orgUsers.get(ivy.orgUser.id)!.status).toBe('active');
  });

  it('cancels an invite and keeps a person who holds an item role or a grant', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    for (const email of ['ivy@example.com', 'max@example.com', 'zoe@example.com']) {
      await w.service.createInvite({ email, sendEmail: false }, owner, s.sarah.person.id);
    }
    const ivy = w.findByEmail('ivy@example.com');
    const max = w.findByEmail('max@example.com');
    const zoe = w.findByEmail('zoe@example.com');
    await w.service.assignRole(ivy.id, 'crs_1', 'instructor', owner);
    w.holdsGrant.add(zoe.id);
    for (const id of [ivy.id, max.id, zoe.id]) {
      await w.service.cancelInvite(id, owner);
    }
    expect(w.orgUsers.has(ivy.id)).toBe(true);
    expect(w.orgUsers.has(zoe.id)).toBe(true);
    expect(w.orgUsers.has(max.id)).toBe(false);
  });
});

describe('review fixes', () => {
  it("checks a pending invite's own role and makes the editor the inviter", async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    await w.service.createInvite(
      { email: 'ben@example.com', roleKey: 'admin', sendEmail: false },
      owner,
      s.sarah.person.id,
    );
    const ben = w.findByEmail('ben@example.com');
    const manager = await roleWith(w, owner, 'Manager', ['people:read', 'people:write']);
    await w.service.setOrgRole(s.emma.orgUser.id, manager.key, owner);
    const emma = await w.actor(s.emma.orgUser.id);
    await expect(w.service.setOrgRole(ben.id, 'member', emma)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await w.service.setOrgRole(ben.id, 'instructor', await w.actor(s.liam.orgUser.id));
    const invite = [...w.invites.values()].find((i) => i.email === 'ben@example.com')!;
    expect(invite.roleKey).toBe('instructor');
    expect(invite.invitedBy).toBe(s.liam.person.id);
  });

  it('answers 404 when an invited person has no pending invite', async () => {
    const ivy = await w.person('Ivy', { status: 'invited' });
    await expect(
      w.service.setOrgRole(ivy.orgUser.id, 'instructor', await w.actor(s.sarah.orgUser.id)),
    ).rejects.toThrow(/not found/);
  });

  it('refuses inviting yourself', async () => {
    await expect(
      w.service.createInvite(
        { email: 'liam@example.com', roleKey: 'instructor' },
        await w.actor(s.liam.orgUser.id),
        s.liam.person.id,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('creates no person for a refused invite', async () => {
    const before = w.people.size;
    await expect(
      w.service.createInvite(
        { email: 'new@example.com', roleKey: 'admin' },
        await w.actor(s.oliver.orgUser.id),
        s.oliver.person.id,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(w.people.size).toBe(before);
  });

  it('answers not found for a reset of a role the organization does not have', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    await expect(w.service.resetRole('no-such-role', owner)).rejects.toBeInstanceOf(NotFoundError);
    const key = await w.service.createRole({ base: 'moderator', name: 'Host' }, owner);
    await expect(w.service.resetRole(key, owner)).rejects.toBeInstanceOf(OrganizationRuleError);
  });

  it('refuses a reset that would repeat a name', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    await w.service.updateRole('instructor', { name: 'Tutor' }, owner);
    await w.service.updateRole('moderator', { name: 'Instructor' }, owner);
    await expect(w.service.resetRole('instructor', owner)).rejects.toBeInstanceOf(
      OrganizationRuleError,
    );
  });

  it('still removes a person when the cleanup afterwards fails', async () => {
    w.apiKeys.revokeAllFor.mockRejectedValue(new Error('auth down'));
    await expect(
      w.service.removePerson(s.oliver.orgUser.id, await w.actor(s.liam.orgUser.id)),
    ).resolves.toBeUndefined();
    expect(w.orgUsers.has(s.oliver.orgUser.id)).toBe(false);
    expect(w.apiKeys.revokeAllFor).toHaveBeenCalledTimes(3);
  });

  it('refuses an acceptance when the inviter lost people:write', async () => {
    const ivy = await w.person('Ivy', { status: 'invited' });
    const owner = await w.actor(s.sarah.orgUser.id);
    const reader = await roleWith(w, owner, 'Reader', ['people:read']);
    await w.service.setOrgRole(s.emma.orgUser.id, reader.key, owner);
    await w.repo.upsertPendingInvite(ORG, {
      email: ivy.person.email,
      firstName: null,
      lastName: null,
      roleKey: 'member',
      invitedBy: s.emma.person.id,
      tokenHash: hashInviteToken('tok'),
      expiresAt: new Date(Date.now() + 60_000),
    });
    await expect(
      w.service.acceptInvite(
        {
          token: 'tok',
          authUserId: ivy.person.externalId!,
          email: ivy.person.email,
        },
        HEADERS,
      ),
    ).rejects.toBeInstanceOf(InviteError);
  });

  it('emits organization.user.updated when an acceptance activates a person', async () => {
    const ivy = await w.person('Ivy', { status: 'invited' });
    await w.repo.upsertPendingInvite(ORG, {
      email: ivy.person.email,
      firstName: null,
      lastName: null,
      roleKey: 'member',
      invitedBy: s.liam.person.id,
      tokenHash: hashInviteToken('tok'),
      expiresAt: new Date(Date.now() + 60_000),
    });
    await w.service.acceptInvite(
      {
        token: 'tok',
        authUserId: ivy.person.externalId!,
        email: ivy.person.email,
      },
      HEADERS,
    );
    expect(w.events.map((e) => e.type)).toContain('organization.user.updated');
  });
});

describe('role key audit', () => {
  it('counts assignments whose role is gone or sits at an unlisted level', async () => {
    await w.roles.setItemRole(ORG, s.james.orgUser.id, 'crs_1', 'course', 'ghost', 'system');
    await w.roles.setOrgRole(ORG, s.emma.orgUser.id, 'instructor', 'system');
    await w.service
      .updateRole('instructor', { levels: ['course'] }, await w.actor(s.sarah.orgUser.id))
      .catch(() => undefined);
    expect(await w.service.auditRoleKeys()).toBe(1);
  });
});

describe('api keys and the organization', () => {
  it('refuses a key role holding a permission you hold nowhere, and unknown roles', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    await w.service.setOrgRole(s.james.orgUser.id, 'instructor', owner);
    const james = await w.actor(s.james.orgUser.id);
    await expect(
      w.service.createApiKey({ name: 'CI', role: 'admin' }, james),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      w.service.createApiKey({ name: 'CI', role: 'ghost' }, james),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(w.apiKeys.create).not.toHaveBeenCalled();
    await expect(
      w.service.createApiKey({ name: 'CI', role: 'instructor', expiresInDays: 30 }, james),
    ).resolves.toMatchObject({
      key: 'secret',
      role: { key: 'instructor', name: 'Instructor' },
      expiresAt: new Date('2026-01-31T00:00:00Z'),
    });
    expect(w.apiKeys.create).toHaveBeenCalledWith(ORG, 'ba_james', {
      name: 'CI',
      roleKey: 'instructor',
      expiresInDays: 30,
    });
  });

  it('refuses to create a key for a key or an app token', async () => {
    const key = await w.service.actorFor(ORG, s.sarah.orgUser.id, { roleKey: 'owner' });
    const app = await w.service.actorFor(ORG, s.sarah.orgUser.id, {
      scopes: ['api_keys:write', 'courses:read'],
    });
    expect(key?.permissions.has('api_keys:write')).toBe(true);
    expect(app?.permissions.has('api_keys:write')).toBe(true);
    await expect(
      w.service.createApiKey({ name: 'CI', role: 'member' }, key!),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      w.service.createApiKey({ name: 'CI', role: 'member' }, app!),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(w.apiKeys.create).not.toHaveBeenCalled();
    await expect(
      w.service.createApiKey({ name: 'CI', role: 'member' }, await w.actor(s.sarah.orgUser.id)),
    ).resolves.toMatchObject({ key: 'secret' });
  });

  it("lists your keys with their role's current name", async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    await w.service.createApiKey({ name: 'CI', role: 'instructor' }, owner);
    await w.service.updateRole('instructor', { name: 'Tutor' }, owner);
    expect(await w.service.listApiKeys(owner)).toEqual([
      expect.objectContaining({ name: 'CI', role: { key: 'instructor', name: 'Tutor' } }),
    ]);
  });

  it("gives a key its role's current permissions, never beyond its creator", async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    const key = await w.service.actorFor(ORG, s.sarah.orgUser.id, { roleKey: 'instructor' });
    expect(key?.permissions.has('courses:write')).toBe(true);
    expect(key?.permissions.has('people:read')).toBe(false);
    expect(key?.permissions.isOwner()).toBe(false);

    await w.service.updateRole('instructor', { permissions: { 'people:read': true } }, owner);
    const changed = await w.service.actorFor(ORG, s.sarah.orgUser.id, { roleKey: 'instructor' });
    expect(changed?.permissions.has('people:read')).toBe(true);

    const member = await w.service.actorFor(ORG, s.james.orgUser.id, { roleKey: 'admin' });
    expect(member?.permissions.has('courses:write')).toBe(false);

    const gone = await w.service.actorFor(ORG, s.sarah.orgUser.id, { roleKey: 'ghost' });
    expect(gone?.permissions.has('courses:read')).toBe(false);
  });

  it('refuses deleting a role an API key carries', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    const host = await roleWith(w, owner, 'Host', ['courses:read']);
    await w.service.createApiKey({ name: 'CI', role: host.key }, owner);
    await expect(w.service.deleteRole(host.key, owner)).rejects.toBeInstanceOf(
      OrganizationRuleError,
    );
    w.keys.length = 0;
    await expect(w.service.deleteRole(host.key, owner)).resolves.toBeUndefined();
  });

  it('renames the organization', async () => {
    const admin = await w.actor(s.liam.orgUser.id);
    const renamed = await w.service.updateOrganization({ name: 'Acme Two' }, admin);
    expect(renamed).toMatchObject({ id: ORG, name: 'Acme Two', slug: 'spanish' });
    expect(w.orgAdmin.updateOrganization).toHaveBeenCalledWith(ORG, {
      name: 'Acme Two',
      slug: undefined,
    });
  });

  it('refuses a taken slug before writing anything', async () => {
    await w.repo.create({ id: 'org_2', name: 'Other', slug: 'taken', createdBy: 'usr_x' });
    await expect(
      w.service.updateOrganization({ slug: 'taken' }, await w.actor(s.liam.orgUser.id)),
    ).rejects.toBeInstanceOf(OrganizationRuleError);
    expect(w.orgAdmin.updateOrganization).not.toHaveBeenCalled();
  });

  it('refuses a Member updating the organization', async () => {
    await expect(
      w.service.updateOrganization({ name: 'x' }, await w.actor(s.oliver.orgUser.id)),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('the deployment role set', () => {
  const replaced = (change: (role: RoleDefinition) => RoleDefinition | null) =>
    DEFAULT_ROLES.map(change).filter((role): role is RoleDefinition => role !== null);

  it('refuses to build the service with an invalid set', () => {
    expect(() => store({ defaultRoles: replaced((r) => (r.key === 'member' ? null : r)) })).toThrow(
      RoleSetError,
    );
    expect(() =>
      store({
        defaultRoles: replaced((r) => (r.key === 'moderator' ? { ...r, levels: ['course'] } : r)),
      }),
    ).toThrow(RoleSetError);
  });

  it('reaches a role the org has not changed, and resolves a changed one from the new base', async () => {
    const {
      w: x,
      sarah,
      james,
    } = await world({
      defaultRoles: replaced((r) =>
        r.key === 'instructor'
          ? { ...r, permissions: ['courses:read', 'courses:write', 'progress:read'] }
          : r,
      ),
    });
    await x.roles.setItemRole(ORG, james.orgUser.id, 'crs_1', 'course', 'instructor', 'system');
    const before = await x.actor(james.orgUser.id);
    expect(before.permissions.has('courses:write', 'crs_1')).toBe(true);
    expect(before.permissions.has('courses:moderate', 'crs_1')).toBe(false);
    await x.service.updateRole(
      'instructor',
      { permissions: { 'courses:delete': true } },
      await x.actor(sarah.orgUser.id),
    );
    const after = await x.actor(james.orgUser.id);
    expect(after.permissions.has('courses:delete', 'crs_1')).toBe(true);
    expect(after.permissions.has('courses:write', 'crs_1')).toBe(true);
    expect(after.permissions.has('courses:moderate', 'crs_1')).toBe(false);
  });

  it('leaves assignments of a dropped key or level contributing nothing, and logs them', async () => {
    const { logger, entries } = createCapturingLogger();
    const {
      w: x,
      james,
      emma,
    } = await world({
      logger,
      defaultRoles: replaced((r) =>
        r.key === 'moderator' ? null : r.key === 'instructor' ? { ...r, levels: ['org'] } : r,
      ),
    });
    await x.roles.setItemRole(ORG, james.orgUser.id, 'crs_1', 'course', 'instructor', 'system');
    await x.roles.setItemRole(ORG, emma.orgUser.id, 'cmy_1', 'community', 'moderator', 'system');
    expect((await x.actor(james.orgUser.id)).permissions.anywhere('courses:write')).toBe(false);
    expect((await x.actor(emma.orgUser.id)).permissions.anywhere('communities:moderate')).toBe(
      false,
    );
    expect(await x.service.auditRoleKeys()).toBe(2);
    expect(entries.filter((e) => e.level === 'warn').map((e) => e.meta?.roleKey)).toEqual([
      'instructor',
      'moderator',
    ]);
  });
});

describe('levels when giving and saving', () => {
  it('refuses Owner and Member on any item', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    for (const key of ['owner', 'member']) {
      for (const item of ['crs_1', 'cmy_1']) {
        await expect(
          w.service.assignRole(s.james.orgUser.id, item, key, owner),
          `${key} on ${item}`,
        ).rejects.toBeInstanceOf(OrganizationRuleError);
      }
    }
    expect(w.assignments.some((a) => a.orgUserId === s.james.orgUser.id)).toBe(false);
  });

  it('refuses a level that is neither the org nor a content type', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    await expect(
      w.service.updateRole('instructor', { levels: ['podcast' as never] }, owner),
    ).rejects.toThrow(/Unknown level podcast/);
    await expect(
      w.service.createRole(
        { base: 'instructor', name: 'Host', levels: ['podcast' as never] },
        owner,
      ),
    ).rejects.toThrow(/Unknown level podcast/);
    await expect(w.service.updateRole('instructor', { levels: [] }, owner)).rejects.toBeInstanceOf(
      OrganizationRuleError,
    );
    expect(w.storedRoles).toEqual([]);
  });
});

describe('deny by default', () => {
  it('refuses every method a person can call to a person who holds nothing', async () => {
    const nobody = await w.actor(s.oliver.orgUser.id);
    await w.service.createInvite(
      { email: 'ivy@example.com', sendEmail: false },
      await w.actor(s.sarah.orgUser.id),
      s.sarah.person.id,
    );
    const ivy = w.findByEmail('ivy@example.com').id;
    const before = { events: w.events.length, assignments: w.assignments.length };
    const calls: Record<string, () => Promise<unknown>> = {
      updateOrganization: () => w.service.updateOrganization({ name: 'x' }, nobody),
      updateRole: () => w.service.updateRole('instructor', { name: 'Tutor' }, nobody),
      createRole: () => w.service.createRole({ base: 'moderator', name: 'Host' }, nobody),
      resetRole: () => w.service.resetRole('instructor', nobody),
      deleteRole: () => w.service.deleteRole('instructor', nobody),
      setOrgRole: () => w.service.setOrgRole(s.james.orgUser.id, 'member', nobody),
      assignRole: () => w.service.assignRole(s.james.orgUser.id, 'crs_1', 'instructor', nobody),
      unassignRole: () => w.service.unassignRole(s.james.orgUser.id, 'crs_1', nobody),
      removePerson: () => w.service.removePerson(s.james.orgUser.id, nobody),
      createInvite: () =>
        w.service.createInvite({ email: 'max@example.com' }, nobody, s.oliver.person.id),
      resendInvite: () => w.service.resendInvite(ivy, nobody, s.oliver.person.id),
      cancelInvite: () => w.service.cancelInvite(ivy, nobody),
      listApiKeys: () => w.service.listApiKeys(nobody),
      createApiKey: () => w.service.createApiKey({ name: 'x', role: 'member' }, nobody),
      deleteApiKey: () => w.service.deleteApiKey('key_1', nobody),
    };
    for (const [name, call] of Object.entries(calls)) {
      await expect(call(), name).rejects.toBeInstanceOf(ForbiddenError);
    }
    expect(w.events).toHaveLength(before.events);
    expect(w.assignments).toHaveLength(before.assignments);
    expect(w.orgUsers.has(ivy)).toBe(true);
    expect(w.apiKeys.create).not.toHaveBeenCalled();
    expect(w.apiKeys.revoke).not.toHaveBeenCalled();
  });
});

describe('escalation', () => {
  it('refuses adding a role that holds a permission the editor lacks', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    const editor = await roleWith(w, owner, 'Role editor', ['roles:read', 'roles:write']);
    await w.service.setOrgRole(s.emma.orgUser.id, editor.key, owner);
    const emma = await w.actor(s.emma.orgUser.id);
    await expect(
      w.service.createRole({ base: 'moderator', name: 'Host' }, emma),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      w.service.createRole(
        { base: 'admin', name: 'Reader', levels: ['org'], permissions: { 'people:read': true } },
        emma,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const lead = await roleWith(w, owner, 'Lead', [
      'roles:read',
      'roles:write',
      'communities:moderate',
    ]);
    await w.service.setOrgRole(s.james.orgUser.id, lead.key, owner);
    await expect(
      w.service.createRole({ base: 'moderator', name: 'Host' }, await w.actor(s.james.orgUser.id)),
    ).resolves.toMatch(/^role_/);
  });

  it('needs rule 2 against the current org role for a Member invite to an existing person', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    const manager = await roleWith(w, owner, 'People manager', ['people:read', 'people:write']);
    await w.service.setOrgRole(s.emma.orgUser.id, manager.key, owner);
    const emma = await w.actor(s.emma.orgUser.id);
    await expect(
      w.service.createInvite(
        { email: s.liam.person.email, roleKey: 'member', sendEmail: false },
        emma,
        s.emma.person.id,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      w.service.createInvite(
        { email: s.oliver.person.email, roleKey: 'member', sendEmail: false },
        emma,
        s.emma.person.id,
      ),
    ).resolves.toMatchObject({ roleKey: 'member' });
    expect(w.assignments.find((a) => a.orgUserId === s.liam.orgUser.id)?.roleKey).toBe('admin');
  });
});

describe('ownership transfer, more', () => {
  const rows = (id: string) =>
    w.assignments.filter((a) => a.orgUserId === id).map((a) => a.roleKey);

  it('gives the previous owner Member by default', async () => {
    await w.service.transferOwnership(
      { newOwnerOrgUserId: s.liam.orgUser.id },
      await w.actor(s.sarah.orgUser.id),
    );
    expect(rows(s.liam.orgUser.id)).toEqual(['owner']);
    expect(rows(s.sarah.orgUser.id)).toEqual([]);
    expect((await w.actor(s.sarah.orgUser.id)).permissions.roleOn().key).toBe('member');
    expect(w.events.map((e) => e.type)).toContain('organization.ownership.transferred');
  });

  it.each([
    ['giving the new owner the owner value', 1],
    ['giving the previous owner the participant value', 2],
    ['the core transaction', 3],
  ])('completes when the owner repeats it after a failure at %s', async (_, step) => {
    const fail = new Error('down');
    if (step === 1) {
      w.orgAdmin.setMembershipOwner.mockRejectedValueOnce(fail);
    } else if (step === 2) {
      w.orgAdmin.setMembershipOwner.mockResolvedValueOnce(undefined).mockRejectedValueOnce(fail);
    } else {
      vi.spyOn(w.roles, 'lock').mockRejectedValueOnce(fail);
    }
    const input = { newOwnerOrgUserId: s.james.orgUser.id };
    await expect(
      w.service.transferOwnership(input, await w.actor(s.sarah.orgUser.id)),
    ).rejects.toBe(fail);
    expect(rows(s.sarah.orgUser.id)).toEqual(['owner']);
    expect(rows(s.james.orgUser.id)).toEqual([]);
    await w.service.transferOwnership(input, await w.actor(s.sarah.orgUser.id));
    expect(rows(s.james.orgUser.id)).toEqual(['owner']);
    expect(rows(s.sarah.orgUser.id)).toEqual([]);
    expect(w.orgAdmin.setMembershipOwner).toHaveBeenLastCalledWith(ORG, 'ba_sarah', false);
    expect(w.events.filter((e) => e.type === 'organization.ownership.transferred')).toHaveLength(1);
  });
});

describe('Better Auth on role changes', () => {
  it('leaves the membership untouched when roles are set, given or removed', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    await w.service.setOrgRole(s.james.orgUser.id, 'instructor', owner);
    await w.service.assignRole(s.emma.orgUser.id, 'cmy_1', 'moderator', owner);
    await w.service.unassignRole(s.emma.orgUser.id, 'cmy_1', owner);
    await w.service.setOrgRole(s.james.orgUser.id, 'member', owner);
    expect(w.orgAdmin.grantMembership).not.toHaveBeenCalled();
    expect(w.orgAdmin.setMembershipOwner).not.toHaveBeenCalled();
    expect(w.orgAdmin.removeMembership).not.toHaveBeenCalled();
  });
});

describe('creating an organization', () => {
  it('starts the new organization with no app', async () => {
    const p = store();
    const owner = await p.person('Sarah');
    const yoga = await p.service.provisionOrganization({
      ownerId: owner.person.id,
      name: 'Yoga',
      slug: 'yoga',
    });
    expect(await p.repo.listApps(yoga.id)).toEqual([]);
    expect([...p.orgs.keys()]).toEqual([yoga.id]);
  });

  it('returns the organization as it is stored, with its own creation time', async () => {
    const p = store();
    const created = await p.service.createOrganization({ name: 'Yoga', slug: 'yoga' }, {});
    const stored = await p.service.getBySlug('yoga');
    expect(created).toEqual({
      id: stored!.id,
      name: 'Yoga',
      slug: 'yoga',
      createdAt: stored!.createdAt,
    });
  });

  it('keeps the slug it is given, and generates one from the name when given none', async () => {
    const p = store();
    await p.service.createOrganization({ name: 'Yoga', slug: 'yoga' }, {});
    await p.service.createOrganization({ name: "Sarah's Yoga!" }, {});
    await p.service.createOrganization({ name: "Sarah's Yoga!" }, {});
    await p.service.createOrganization({ name: '!!!' }, {});
    const slugs = p.orgAdmin.createOrganization.mock.calls.map(
      (call) => (call[1] as { slug: string }).slug,
    );
    expect(slugs[0]).toBe('yoga');
    expect(slugs[1]).toMatch(/^sarah-s-yoga-[a-z0-9]{6}$/);
    expect(slugs[2]).toMatch(/^sarah-s-yoga-[a-z0-9]{6}$/);
    expect(slugs[2]).not.toBe(slugs[1]);
    expect(slugs[3]).toMatch(/^[a-z0-9]{6}$/);
  });
});

describe('platform', () => {
  const PLATFORM = { email: 'Platform@Example.test', name: 'Shop' };
  const SHOWN = { firstName: 'Sarah', lastName: 'Lee', email: 'sarah@sarahsyoga.example' };

  it('creates the platform account once, an org it owns, and an Owner key for it', async () => {
    const p = store({ platform: PLATFORM });
    const first = await p.service.createPlatformOrganization({
      name: "Sarah's Yoga",
      slug: 'sarahs-yoga',
      metadata: { plan: 'pro' },
      platformAccount: SHOWN,
    });
    expect(await p.repo.listApps(first.organization.id)).toEqual([]);
    expect(p.accounts.createAccount).toHaveBeenCalledWith({
      email: 'platform@example.test',
      name: 'Shop',
    });
    const account = [...p.people.values()].find((x) => x.email === 'platform@example.test')!;
    expect(first.organization).toMatchObject({
      name: "Sarah's Yoga",
      slug: 'sarahs-yoga',
      metadata: { plan: 'pro' },
    });
    expect(p.orgs.get(first.organization.id)?.metadata).toEqual({ plan: 'pro' });
    expect(first.apiKey).toMatchObject({
      key: 'secret',
      name: 'Platform',
      role: { key: 'owner', name: 'Owner' },
      expiresAt: null,
    });
    expect(p.apiKeys.create).toHaveBeenCalledWith(first.organization.id, account.externalId, {
      name: 'Platform',
      roleKey: 'owner',
    });
    const owner = await p.service.actorFor(
      first.organization.id,
      [...p.orgUsers.values()].find((u) => u.orgId === first.organization.id)!.id,
    );
    expect(owner?.permissions.isOwner()).toBe(true);

    const second = await p.service.createPlatformOrganization({
      name: 'Emma Art',
      platformAccount: SHOWN,
    });
    expect(second.organization.slug).toMatch(/^emma-art-[a-z0-9]{6}$/);
    expect(p.accounts.createAccount).toHaveBeenCalledTimes(1);
    expect(second.apiKey.name).toBe('Platform');
    expect(second.organization.metadata).toEqual({});
  });

  it('stores the metadata with organization.updated, and keeps none when that event cannot be saved', async () => {
    const p = store({ platform: PLATFORM });
    const { organization } = await p.service.createPlatformOrganization({
      name: 'Yoga',
      slug: 'yoga',
      metadata: { plan: 'pro' },
      platformAccount: SHOWN,
    });
    expect(p.events.filter((event) => event.type === 'organization.updated')).toEqual([
      expect.objectContaining({
        orgId: organization.id,
        data: expect.objectContaining({ id: organization.id, metadata: { plan: 'pro' } }),
      }),
    ]);

    const failing = store({ platform: PLATFORM, failAppendTypes: ['organization.updated'] });
    await expect(
      failing.service.createPlatformOrganization({
        name: 'Yoga',
        slug: 'yoga',
        metadata: { plan: 'pro' },
        platformAccount: SHOWN,
      }),
    ).rejects.toThrow('outbox failed');
    expect([...failing.orgs.values()].map((org) => org.metadata)).toEqual([{}]);
    expect(failing.apiKeys.create).not.toHaveBeenCalled();
  });

  it('creates another key only in an org the platform account belongs to', async () => {
    const p = store({ platform: PLATFORM });
    const { organization } = await p.service.createPlatformOrganization({
      name: 'Yoga',
      slug: 'yoga',
      platformAccount: SHOWN,
    });
    await expect(p.service.createPlatformApiKey(organization.id, 'Rotated')).resolves.toMatchObject(
      { name: 'Rotated', role: { key: 'owner' } },
    );
    await p.repo.create({ id: 'org_other', name: 'Other', slug: 'other', createdBy: 'usr_x' });
    await expect(p.service.createPlatformApiKey('org_other', 'x')).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(p.service.createPlatformApiKey('org_missing', 'x')).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('finds by slug only an org the platform created', async () => {
    const p = store({ platform: PLATFORM });
    const { organization } = await p.service.createPlatformOrganization({
      name: 'Yoga',
      slug: 'yoga',
      metadata: { plan: 'pro' },
      platformAccount: SHOWN,
    });
    await expect(p.service.getPlatformOrganization('yoga')).resolves.toEqual(organization);
    await p.repo.create({ id: 'org_other', name: 'Other', slug: 'other', createdBy: 'usr_x' });
    await expect(p.service.getPlatformOrganization('other')).rejects.toBeInstanceOf(NotFoundError);
    const account = [...p.people.values()].find((x) => x.email === 'platform@example.test')!;
    await p.service.addOrgUser({ orgId: 'org_other', userId: account.id });
    await expect(p.service.getPlatformOrganization('other')).rejects.toBeInstanceOf(NotFoundError);
    await expect(p.service.getPlatformOrganization('missing')).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('still finds an org the platform created after ownership moves, and the new owner is the owner', async () => {
    const p = store({ platform: PLATFORM });
    const { organization } = await p.service.createPlatformOrganization({
      name: 'Yoga',
      slug: 'yoga',
      platformAccount: SHOWN,
    });
    const creator = [...p.orgUsers.values()].find((user) => user.orgId === organization.id)!;
    const jamesId = 'usr_james';
    p.people.set(jamesId, {
      id: jamesId,
      email: 'james@example.com',
      externalId: 'ba_james',
      firstName: 'James',
      lastName: null,
    });
    const james = await p.repo.createOrgUser({
      orgId: organization.id,
      userId: jamesId,
      status: 'active',
    });
    await p.service.transferOwnership(
      { newOwnerOrgUserId: james.id },
      (await p.service.actorFor(organization.id, creator.id))!,
    );
    await p.service.updateOrganization(
      { name: 'Yoga Studio' },
      (await p.service.actorFor(organization.id, james.id))!,
    );
    await expect(p.service.getPlatformOrganization('yoga')).resolves.toMatchObject({
      id: organization.id,
      slug: 'yoga',
    });
    expect(p.orgs.get(organization.id)?.createdBy).toBe(creator.userId);
    expect(p.orgs.get(organization.id)).not.toHaveProperty('ownerId');
    expect((await p.service.actorFor(organization.id, james.id))?.permissions.isOwner()).toBe(true);
    expect((await p.service.actorFor(organization.id, creator.id))?.permissions.isOwner()).toBe(
      false,
    );
    for (const event of p.events) {
      expect(event.data).not.toHaveProperty('ownerId');
      if (
        event.type === 'organization.created' ||
        event.type === 'organization.updated' ||
        event.type === 'organization.deleted'
      ) {
        const published = organizationEvents.organizationUpdated.publicData.parse(event.data);
        expect(published).not.toHaveProperty('ownerId');
        expect(published).not.toHaveProperty('createdBy');
        expect(JSON.stringify(published)).not.toContain(creator.userId);
      }
    }
  });

  it('stores how the platform account appears in an org, and changes it', async () => {
    const p = store({ platform: PLATFORM });
    const { organization } = await p.service.createPlatformOrganization({
      name: 'Yoga',
      slug: 'yoga',
      platformAccount: SHOWN,
    });
    expect(organization.platformAccount).toEqual(SHOWN);
    await expect(p.service.getPlatformOrganization('yoga')).resolves.toEqual(organization);

    const moved = { firstName: 'Emma', lastName: 'Stone', email: 'emma@sarahsyoga.example' };
    await expect(
      p.service.updatePlatformOrganization(organization.id, { platformAccount: moved }),
    ).resolves.toEqual({ ...organization, platformAccount: moved });
    await expect(p.service.getPlatformOrganization('yoga')).resolves.toMatchObject({
      platformAccount: moved,
    });

    await p.repo.create({ id: 'org_other', name: 'Other', slug: 'other', createdBy: 'usr_x' });
    await expect(
      p.service.updatePlatformOrganization('org_other', { platformAccount: moved }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      p.service.updatePlatformOrganization('org_missing', { platformAccount: moved }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('shows a platform account without a last name by its first name alone', async () => {
    const p = store({ platform: PLATFORM });
    const single = { firstName: 'Sarahs Yoga', email: 'team@sarahsyoga.example' };
    const { organization } = await p.service.createPlatformOrganization({
      name: 'Yoga',
      slug: 'yoga',
      platformAccount: single,
    });
    expect(organization.platformAccount).toEqual({ ...single, lastName: null });
    await expect(p.service.getPlatformOrganization('yoga')).resolves.toEqual(organization);

    const account = [...p.people.values()].find((x) => x.email === 'platform@example.test')!;
    const accountIn = [...p.orgUsers.values()].find(
      (user) => user.orgId === organization.id && user.userId === account.id,
    )!;
    await expect(p.service.personIn(organization.id, account.id)).resolves.toEqual({
      ...single,
      lastName: null,
    });
    await expect(p.service.displayNames(organization.id, [accountIn.id])).resolves.toEqual({
      [accountIn.id]: 'Sarahs Yoga',
    });

    const named = await p.service.updatePlatformOrganization(organization.id, {
      platformAccount: { ...single, lastName: 'Lee' },
    });
    expect(named.platformAccount?.lastName).toBe('Lee');
    const cleared = await p.service.updatePlatformOrganization(organization.id, {
      platformAccount: { ...single, lastName: null },
    });
    expect(cleared.platformAccount).toEqual({ ...single, lastName: null });
  });

  it('returns no platform account for an org created before it was recorded', async () => {
    const p = store({ platform: PLATFORM });
    const { organization } = await p.service.createPlatformOrganization({
      name: 'Yoga',
      slug: 'yoga',
      platformAccount: SHOWN,
    });
    p.settings.clear();
    await expect(p.service.getPlatformOrganization('yoga')).resolves.toEqual({
      ...organization,
      platformAccount: null,
    });
    const account = [...p.people.values()].find((x) => x.email === 'platform@example.test')!;
    await expect(p.service.personIn(organization.id, account.id)).resolves.toMatchObject({
      email: 'platform@example.test',
    });
    const accountIn = [...p.orgUsers.values()].find(
      (user) => user.orgId === organization.id && user.userId === account.id,
    )!;
    await expect(p.service.displayNames(organization.id, [accountIn.id])).resolves.toEqual({
      [accountIn.id]: account.firstName,
    });
    await expect(
      p.service.updatePlatformOrganization(organization.id, { platformAccount: SHOWN }),
    ).resolves.toMatchObject({ platformAccount: SHOWN });
  });

  it('keeps nothing about the platform account when the org cannot be saved', async () => {
    const failing = store({ platform: PLATFORM, failAppendTypes: ['organization.updated'] });
    await expect(
      failing.service.createPlatformOrganization({
        name: 'Yoga',
        slug: 'yoga',
        platformAccount: SHOWN,
      }),
    ).rejects.toThrow('outbox failed');
    expect([...failing.settings.values()]).toEqual([]);
  });

  it('gives the platform account the name and email it has in each org', async () => {
    const p = store({ platform: PLATFORM });
    const { organization: yoga } = await p.service.createPlatformOrganization({
      name: 'Yoga',
      slug: 'yoga',
      platformAccount: SHOWN,
    });
    const { organization: art } = await p.service.createPlatformOrganization({
      name: 'Art',
      platformAccount: { firstName: 'Emma', lastName: 'Stone', email: 'emma@art.example' },
    });
    const account = [...p.people.values()].find((x) => x.email === 'platform@example.test')!;
    p.people.set('usr_james', {
      id: 'usr_james',
      email: 'james@example.com',
      externalId: 'ba_james',
      firstName: 'James',
      lastName: null,
    });

    await expect(p.service.personIn(yoga.id, account.id)).resolves.toEqual(SHOWN);
    await expect(p.service.personIn(art.id, account.id)).resolves.toEqual({
      firstName: 'Emma',
      lastName: 'Stone',
      email: 'emma@art.example',
    });
    await expect(p.service.personIn(yoga.id, 'usr_james')).resolves.toEqual({
      email: 'james@example.com',
      firstName: 'James',
      lastName: null,
    });
    await expect(p.service.personIn(yoga.id, 'usr_missing')).resolves.toBeNull();
    await p.repo.create({ id: 'org_other', name: 'Other', slug: 'other', createdBy: 'usr_x' });
    await expect(p.service.personIn('org_other', account.id)).resolves.toMatchObject({
      email: 'platform@example.test',
    });

    const accountIn = [...p.orgUsers.values()].find(
      (user) => user.orgId === yoga.id && user.userId === account.id,
    )!;
    await expect(p.service.displayNames(yoga.id, [accountIn.id])).resolves.toEqual({
      [accountIn.id]: 'Sarah Lee',
    });
  });

  it('knows the platform account by email, whatever its case', () => {
    const p = store({ platform: PLATFORM });
    expect(p.service.isPlatformAccount('PLATFORM@example.test')).toBe(true);
    expect(p.service.isPlatformAccount('sarah@example.com')).toBe(false);
    expect(store().service.isPlatformAccount('platform@example.test')).toBe(false);
  });
});

describe('people on a domain', () => {
  const GLOBEX = 'org_globex';
  const GLOBEX_APP: App = {
    orgId: GLOBEX,
    id: 'app_globex',
    name: 'Globex',
    slug: 'globex',
    domain: 'https://globex.platform.test',
    courses: true,
    community: true,
  };

  async function globex() {
    await w.repo.create({ id: GLOBEX, name: 'Globex', slug: 'globex', createdBy: 'usr_0' });
    await w.repo.createApp(GLOBEX_APP);
  }

  describe('a sign-in or reset link', () => {
    it("is written at the app's domain it returns to, for a person active in that organization", async () => {
      expect(
        await w.service.linkDomain(s.james.person.email, 'https://club.test', [
          'https://club.test',
        ]),
      ).toEqual({ refused: false, domain: 'https://club.test' });
    });

    it("keeps its address when it returns to a domain that is no app's", async () => {
      expect(
        await w.service.linkDomain(s.james.person.email, 'https://admin.test', [
          'https://admin.test',
        ]),
      ).toEqual({ refused: false, domain: null });
      expect(await w.service.linkDomain('nobody@example.com', null, [])).toEqual({
        refused: false,
        domain: null,
      });
    });

    it('is refused when any domain it names is an app of an organization the person is not active in', async () => {
      await globex();
      const invited = await w.person('Noah', { status: 'invited' });
      expect(
        await w.service.linkDomain(s.james.person.email, GLOBEX_APP.domain, [GLOBEX_APP.domain]),
      ).toEqual({ refused: true });
      expect(
        await w.service.linkDomain(s.james.person.email, 'https://club.test', [
          'https://club.test',
          GLOBEX_APP.domain,
        ]),
      ).toEqual({ refused: true });
      expect(
        await w.service.linkDomain(invited.person.email, 'https://club.test', [
          'https://club.test',
        ]),
      ).toEqual({ refused: true });
      expect(
        await w.service.linkDomain('nobody@example.com', 'https://club.test', [
          'https://club.test',
        ]),
      ).toEqual({ refused: true });
    });
  });

  describe('the app of a person', () => {
    it('is the app of the first domain that is one, when the person is active there', async () => {
      const at = await w.service.appOfPerson(s.james.person.email, [
        'https://mail.test',
        'https://club.test',
        'https://learn.test',
      ]);
      expect(at).toEqual(CLUB);
    });

    it("is nothing for an invited person, an unknown address or a domain that is no app's", async () => {
      const invited = await w.person('Noah', { status: 'invited' });
      expect(await w.service.appOfPerson(invited.person.email, ['https://club.test'])).toBeNull();
      expect(await w.service.appOfPerson('nobody@example.com', ['https://club.test'])).toBeNull();
      expect(await w.service.appOfPerson(s.james.person.email, ['https://x.test'])).toBeNull();
      expect(await w.service.appOfPerson(s.james.person.email, [])).toBeNull();
    });
  });

  describe('the organization of a session', () => {
    async function inGlobex(name: string, status: OrgUser['status'] = 'active') {
      const person = [...w.people.values()].find((p) => p.firstName === name)!;
      return w.repo.createOrgUser({ orgId: GLOBEX, userId: person.id, status });
    }

    it("is the organization of the app's domain for a person active in it", async () => {
      await globex();
      await inGlobex('Sarah');
      expect(await w.service.sessionOrganization(s.sarah.person, ['https://learn.test'])).toEqual({
        refused: false,
        orgId: ORG,
      });
      expect(await w.service.sessionOrganization(s.sarah.person, [GLOBEX_APP.domain])).toEqual({
        refused: false,
        orgId: GLOBEX,
      });
    });

    it('is refused for a person who is not in that organization', async () => {
      await globex();
      expect(await w.service.sessionOrganization(s.james.person, [GLOBEX_APP.domain])).toEqual({
        refused: true,
      });
    });

    it('has no organization for a person with an open invite there, and is refused once it lapsed', async () => {
      const liam = await w.actor(s.liam.orgUser.id);
      await w.service.createInvite({ email: 'emma.new@example.com' }, liam, s.liam.person.id);
      const emma = [...w.people.values()].find((p) => p.email === 'emma.new@example.com')!;
      expect(await w.service.sessionOrganization(emma, ['https://learn.test'])).toEqual({
        refused: false,
        orgId: null,
      });
      const invite = [...w.invites.values()].find((i) => i.email === emma.email)!;
      w.invites.set(invite.id, { ...invite, expiresAt: new Date(Date.now() - 1000) });
      expect(await w.service.sessionOrganization(emma, ['https://learn.test'])).toEqual({
        refused: true,
      });
      w.invites.set(invite.id, { ...invite, status: 'canceled' });
      expect(await w.service.sessionOrganization(emma, ['https://learn.test'])).toEqual({
        refused: true,
      });
    });

    it('tells whether an address has an open invite to any organization', async () => {
      await globex();
      const liam = await w.actor(s.liam.orgUser.id);
      await w.service.createInvite({ email: 'emma.new@example.com' }, liam, s.liam.person.id);
      const emma = [...w.people.values()].find((p) => p.email === 'emma.new@example.com')!;
      expect(await w.service.hasOpenInvite('emma.new@example.com')).toBe(true);
      expect(await w.service.hasOpenInvite('nobody@example.com')).toBe(false);
      expect(await w.service.hasOpenInvite(s.james.person.email)).toBe(false);

      const invite = [...w.invites.values()].find((i) => i.email === emma.email)!;
      for (const closed of [
        { expiresAt: new Date(Date.now() - 1000) },
        { status: 'canceled' as const },
        { status: 'accepted' as const },
      ]) {
        w.invites.set(invite.id, { ...invite, ...closed });
        expect(await w.service.hasOpenInvite(emma.email)).toBe(false);
      }

      await w.repo.createOrgUser({ orgId: GLOBEX, userId: emma.id, status: 'invited' });
      await w.repo.upsertPendingInvite(GLOBEX, {
        email: emma.email,
        firstName: null,
        lastName: null,
        roleKey: 'member',
        invitedBy: s.liam.person.id,
        tokenHash: 'hash',
        expiresAt: new Date(Date.now() + 60_000),
      });
      expect(await w.service.hasOpenInvite(emma.email)).toBe(true);
    });

    it("takes the first domain that is an app's", async () => {
      await globex();
      await inGlobex('Sarah');
      expect(
        await w.service.sessionOrganization(s.sarah.person, [
          'https://mail.test',
          GLOBEX_APP.domain,
          'https://learn.test',
        ]),
      ).toEqual({ refused: false, orgId: GLOBEX });
    });

    it('on any other domain is the organization of a person in exactly one, and none otherwise', async () => {
      await globex();
      expect(await w.service.sessionOrganization(s.james.person, ['https://admin.test'])).toEqual({
        refused: false,
        orgId: ORG,
      });
      expect(await w.service.sessionOrganization(s.james.person, [])).toEqual({
        refused: false,
        orgId: ORG,
      });
      await inGlobex('Sarah');
      expect(await w.service.sessionOrganization(s.sarah.person, ['https://admin.test'])).toEqual({
        refused: false,
        orgId: null,
      });
      expect(
        await w.service.sessionOrganization({ id: 'usr_none', email: 'none@example.com' }, []),
      ).toEqual({ refused: false, orgId: null });
    });

    it("accepts on an app's domain only a session for that app's organization", () => {
      const at = (organization: { id: string; externalId: string | null }) => ({
        app: CLUB,
        organization: { ...organization, name: 'Acme', slug: 'acme' },
      });
      expect(w.service.acceptsSession(at({ id: ORG, externalId: null }), ORG)).toBe(true);
      expect(w.service.acceptsSession(at({ id: ORG, externalId: 'ba_1' }), 'ba_1')).toBe(true);
      expect(w.service.acceptsSession(at({ id: ORG, externalId: 'ba_1' }), ORG)).toBe(false);
      expect(w.service.acceptsSession(at({ id: ORG, externalId: null }), GLOBEX)).toBe(false);
    });

    it('resolves the caller of a session with the app of the domain, in one lookup', async () => {
      await globex();
      const authOrgId = w.orgs.get(ORG)!.externalId!;
      const account = s.james.person.externalId!;
      const caller = { orgId: ORG, orgUserId: s.james.orgUser.id };
      const callerFacts = vi.spyOn(w.roles, 'callerFacts');

      expect(
        await w.service.resolveSessionCaller(authOrgId, account, GLOBEX_APP.domain),
      ).toMatchObject({ caller, at: { app: GLOBEX_APP, organization: { id: GLOBEX } } });
      expect(callerFacts).toHaveBeenCalledTimes(1);
      expect(
        await w.service.resolveSessionCaller(authOrgId, account, 'https://nobody.test'),
      ).toMatchObject({ caller, at: null });
      expect(await w.service.resolveSessionCaller(authOrgId, account, null)).toMatchObject({
        caller,
        at: null,
      });
      expect(
        await w.service.resolveSessionCaller('org_missing', account, GLOBEX_APP.domain),
      ).toMatchObject({ caller: null, at: { app: GLOBEX_APP } });
    });

    it("describes on an app's domain only an invite to that app's organization", async () => {
      await w.repo.upsertPendingInvite(ORG, {
        email: 'ivy@example.com',
        firstName: null,
        lastName: null,
        roleKey: 'member',
        invitedBy: s.liam.person.id,
        tokenHash: hashInviteToken('tok'),
        expiresAt: new Date(Date.now() + 60_000),
      });
      const at = (id: string) => ({
        app: CLUB,
        organization: { id, externalId: null, name: 'Acme', slug: 'acme' },
      });
      expect(await w.service.describeInvite('tok', at(ORG))).toMatchObject({
        email: 'ivy@example.com',
      });
      expect(await w.service.describeInvite('tok', null)).toMatchObject({
        email: 'ivy@example.com',
      });
      await expect(w.service.describeInvite('tok', at(GLOBEX))).rejects.toBeInstanceOf(
        NotFoundError,
      );
    });

    it("lets a session on an app's domain switch only to that app's organization", () => {
      const at = {
        app: CLUB,
        organization: { id: ORG, externalId: 'ba_1', name: 'Acme', slug: 'acme' },
      };
      expect(w.service.acceptsSwitch(at, { id: 'ba_1' })).toBe(true);
      expect(w.service.acceptsSwitch(at, { id: GLOBEX })).toBe(false);
      expect(w.service.acceptsSwitch(at, { slug: 'acme' })).toBe(true);
      expect(w.service.acceptsSwitch(at, { slug: 'globex' })).toBe(false);
      expect(w.service.acceptsSwitch(at, { id: null })).toBe(true);
      expect(w.service.acceptsSwitch(at, {})).toBe(true);
    });

    it("treats one of the installation's own addresses as no app's, even when an app has it", async () => {
      await w.repo.createApp({ ...GLOBEX_APP, domain: 'https://admin.platform.test' });
      expect(
        await w.service.resolveSessionCaller(
          w.orgs.get(ORG)!.externalId!,
          s.james.person.externalId!,
          'https://admin.platform.test',
        ),
      ).toMatchObject({ caller: { orgId: ORG }, at: null });
      expect(
        await w.service.sessionOrganization(s.james.person, ['https://admin.platform.test']),
      ).toEqual({ refused: false, orgId: ORG });
      expect(
        await w.service.linkDomain(s.james.person.email, 'https://admin.platform.test', [
          'https://admin.platform.test',
        ]),
      ).toEqual({ refused: false, domain: null });
    });

    it('logs a refused sign-in with the organization and the app', async () => {
      const { logger, entries } = createCapturingLogger();
      const logged = await world({ logger });
      await logged.w.repo.create({
        id: GLOBEX,
        name: 'Globex',
        slug: 'globex',
        createdBy: 'usr_0',
      });
      await logged.w.repo.createApp(GLOBEX_APP);
      await logged.w.service.sessionOrganization(logged.james.person, [GLOBEX_APP.domain]);
      expect(entries).toContainEqual(
        expect.objectContaining({
          level: 'warn',
          meta: expect.objectContaining({
            orgId: GLOBEX,
            appId: GLOBEX_APP.id,
            userId: logged.james.person.id,
          }),
        }),
      );
    });
  });
});

describe('people through organizations', () => {
  it('find org users by their user ids', async () => {
    await expect(
      w.service.getOrgUsersByUserIds(ORG, [s.james.person.id, 'usr_missing', s.james.person.id]),
    ).resolves.toEqual([s.james.orgUser]);
  });

  it('resolve the caller from the account id in one lookup', async () => {
    const externalId = w.people.get(s.james.orgUser.userId)!.externalId!;
    const callerFacts = vi.spyOn(w.roles, 'callerFacts');
    const caller = await w.service.resolveCaller(
      [...w.orgs.values()].find((o) => o.id === ORG)!.externalId!,
      externalId,
    );
    expect(caller?.userId).toBe(s.james.orgUser.userId);
    expect(callerFacts).toHaveBeenCalledTimes(1);
    expect(callerFacts).toHaveBeenCalledWith(expect.any(String), externalId, null);
  });
});
