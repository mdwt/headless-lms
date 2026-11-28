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
import type { HolderRecord, TeamPageQuery, TeamRecord } from './members.js';
import type { Invite, Organization, OrgUser, OrgUserProfile } from './model.js';
import type { StoredOrgRole } from './org-roles.js';
import type { AssignmentRow } from './effective-permissions.js';
import type { IdentityService } from '../identity/index.js';
import type { NewDomainEvent } from '../shared/ports.js';
import type { Actor } from '../shared/actor.js';
import type { App, ContentType, Permission, RoleAssignment } from '../types/index.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../shared/errors.js';
import { InviteError, OrganizationRuleError } from './members.js';
import { hashInviteToken } from '../shared/invite-token.js';
import { createCapturingLogger } from '../shared/logger.js';
import type { Logger } from '../shared/ports.js';
import { DEFAULT_ROLES, RoleSetError, type RoleDefinition } from './default-roles.js';
import { actorWith } from './testing.js';

const ORG = 'org_1';
const OWNER_KEY = 'owner';
const FIRST_PAGE = { page: 1, pageSize: 20 };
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
  } = {},
) {
  const orgs = new Map<string, Organization>();
  const orgUsers = new Map<string, OrgUser>();
  const people = new Map<string, Person>();
  const invites = new Map<string, Invite>();
  const apps = new Map<string, App>();
  const assignments: RoleAssignment[] = [];
  const storedRoles: StoredOrgRole[] = [];
  const content = new Map<string, ContentType>([
    ['crs_1', 'course'],
    ['crs_2', 'course'],
    ['cmy_1', 'community'],
  ]);
  const titles = new Map<string, string>([
    ['crs_1', 'Spanish Basics'],
    ['crs_2', 'Spanish Grammar'],
    ['cmy_1', 'Spring cohort'],
  ]);
  const events: NewDomainEvent[] = [];
  const blocked = new Set<string>();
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

  const bestInvite = (orgId: string, email: string): Invite | undefined => {
    const own = [...invites.values()].filter(
      (invite) => invite.orgId === orgId && invite.email.toLowerCase() === email.toLowerCase(),
    );
    return own.find((invite) => invite.status === 'pending') ?? own.at(-1);
  };

  const profileOf = (u: OrgUser): OrgUserProfile => {
    const p = people.get(u.userId);
    const active = u.status === 'active';
    return {
      id: u.id,
      status: u.status,
      firstName: active ? (p?.firstName ?? null) : null,
      lastName: active ? (p?.lastName ?? null) : null,
      email: active ? (p?.email ?? null) : (bestInvite(u.orgId, p?.email ?? '')?.email ?? null),
      image: null,
      displayName: null,
      headline: null,
      bio: null,
      imageAssetOrgId: null,
      imageAssetId: null,
    };
  };

  const byName = (way: number) => (a: OrgUserProfile, b: OrgUserProfile) => {
    if ((a.status === 'invited') !== (b.status === 'invited')) {
      return a.status === 'invited' ? 1 : -1;
    }
    const x = a.firstName;
    const y = b.firstName;
    if (x !== y) {
      return x === null ? 1 : y === null ? -1 : way * x.localeCompare(y);
    }
    return way * a.id.localeCompare(b.id);
  };

  const pageOf = <T>(rows: T[], query: { page: number; pageSize: number }) => {
    const start = (query.page - 1) * query.pageSize;
    return {
      rows: rows.slice(start, start + query.pageSize),
      total: rows.length,
      page: query.page,
      pageSize: query.pageSize,
    };
  };

  const teamRecords = (orgId: string, query: TeamPageQuery): TeamRecord[] => {
    const rows: TeamRecord[] = [];
    for (const u of orgUsers.values()) {
      if (u.orgId !== orgId) {
        continue;
      }
      const own = assignments.filter((a) => a.orgUserId === u.id);
      const invite = bestInvite(orgId, people.get(u.userId)?.email ?? '');
      const pending =
        u.status === 'invited' && invite?.status === 'pending' ? invite.roleKey : null;
      const team = own.length > 0 || (pending !== null && pending !== query.memberRoleKey);
      const orgRoleKey = own.find((a) => a.contentId === null)?.roleKey ?? null;
      const effective = pending ?? orgRoleKey ?? query.memberRoleKey;
      const profile = profileOf(u);
      const needle = query.search?.trim().toLowerCase();
      if (
        !team ||
        (query.statuses && !query.statuses.includes(u.status)) ||
        (query.roleKeys &&
          !query.roleKeys.includes(effective) &&
          !own.some((a) => a.contentId !== null && query.roleKeys!.includes(a.roleKey))) ||
        (needle &&
          ![profile.firstName, profile.lastName, profile.email].some((v) =>
            v?.toLowerCase().includes(needle),
          ))
      ) {
        continue;
      }
      rows.push({
        profile,
        joinedAt: u.createdAt,
        orgRoleKey,
        inviteRoleKey: pending,
        invitedAt: invite?.status === 'pending' ? invite.createdAt : null,
        items: own
          .filter((a) => a.contentId !== null && a.contentType !== null)
          .map((a) => ({
            contentId: a.contentId!,
            contentType: a.contentType!,
            roleKey: a.roleKey,
            title: titles.get(a.contentId!) ?? null,
          })),
      });
    }
    const way = query.sort.direction === 'desc' ? -1 : 1;
    const names = new Map(query.roleNames.map((role) => [role.key, role.name]));
    const roleOf = (row: TeamRecord) =>
      (names.get(row.inviteRoleKey ?? row.orgRoleKey ?? query.memberRoleKey) ?? '').toLowerCase();
    return rows.sort((a, b) => {
      const byId = way * a.profile.id.localeCompare(b.profile.id);
      switch (query.sort.field) {
        case 'role':
          return way * roleOf(a).localeCompare(roleOf(b)) || byId;
        case 'status':
          return way * a.profile.status.localeCompare(b.profile.status) || byId;
        default:
          return byName(way)(a.profile, b.profile);
      }
    });
  };

  const repo: OrganizationsRepository = {
    createApp: async (app) => save(app),
    listApps: async (orgId) => [...apps.values()].filter((app) => app.orgId === orgId),
    listAppPage: async () => {
      throw new Error('not used');
    },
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
        ownerId: input.ownerId,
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
    delete: async (id) => orgs.get(id)!,
    findById: async (id) => orgs.get(id) ?? null,
    listIds: async () => [...orgs.keys()],
    findByExternalId: async (id) => [...orgs.values()].find((o) => o.externalId === id) ?? null,
    findBySlug: async (slug) => [...orgs.values()].find((o) => o.slug === slug) ?? null,
    setMetadata: async (id, metadata) => {
      const updated = { ...orgs.get(id)!, metadata };
      orgs.set(id, updated);
      return updated;
    },
    findSettings: async () => null,
    patchSettings: async (_orgId, _scopeId, patch) => patch,
    upsertPendingInvite: async (orgId, input) => {
      const existing = [...invites.values()].find(
        (i) => i.orgId === orgId && i.email === input.email && i.status === 'pending',
      );
      const invite: Invite = {
        id: existing?.id ?? next('ivt'),
        orgId,
        email: input.email,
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
      if (blocked.has(id)) {
        throw new ConflictError(
          'This person has written posts, comments or messages and cannot be deleted',
        );
      }
      orgUsers.delete(id);
      for (let i = assignments.length - 1; i >= 0; i--) {
        if (assignments[i]!.orgUserId === id) {
          assignments.splice(i, 1);
        }
      }
      return u;
    },
    findInvitesByEmails: async (orgId, emails) => {
      const wanted = new Set(emails.map((email) => email.toLowerCase()));
      const latest = new Map<string, Invite>();
      for (const invite of invites.values()) {
        const email = invite.email.toLowerCase();
        if (invite.orgId !== orgId || !wanted.has(email)) {
          continue;
        }
        const seen = latest.get(email);
        if (!seen || (seen.status !== 'pending' && invite.status === 'pending')) {
          latest.set(email, invite);
        }
      }
      return [...latest.values()];
    },
    findOrgUsers: async (orgId, filter) =>
      [...orgUsers.values()]
        .filter(
          (u) =>
            u.orgId === orgId &&
            (filter.userIds === undefined || filter.userIds.includes(u.userId)),
        )
        .sort((a, b) => a.id.localeCompare(b.id)),
    teamPage: async (orgId, query) => pageOf(teamRecords(orgId, query), query),
    studentPage: async () => {
      throw new Error('not used');
    },
    communityMemberPage: async () => {
      throw new Error('not used');
    },
    directoryPage: async () => {
      throw new Error('not used');
    },
    callerFacts: async (authOrgId, userId) => {
      const org = [...orgs.values()].find((o) => o.externalId === authOrgId);
      if (!org) {
        return null;
      }
      const user = userId ? people.get(userId) : undefined;
      const orgUser = user
        ? [...orgUsers.values()].find((u) => u.orgId === org.id && u.userId === user.id)
        : undefined;
      return {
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
    assignmentPageOf: async (_orgId, id, query) => {
      const own = assignments.filter((a) => a.orgUserId === id).map(toRow);
      const orgLevel = own.filter((a) => a.contentId === null);
      const rows = [
        ...(orgLevel.length > 0
          ? orgLevel
          : [{ roleKey: query.defaultOrgRole, contentId: null, contentType: null }]),
        ...own.filter((a) => a.contentId !== null),
      ];
      const from = (query.page - 1) * query.pageSize;
      return {
        rows: rows.slice(from, from + query.pageSize),
        total: rows.length,
        page: query.page,
        pageSize: query.pageSize,
      };
    },
    assignmentsOfMany: async (_orgId, ids) => {
      const out = new Map<string, AssignmentRow[]>();
      for (const a of assignments.filter((x) => ids.includes(x.orgUserId))) {
        out.set(a.orgUserId, [...(out.get(a.orgUserId) ?? []), toRow(a)]);
      }
      return out;
    },
    holderPage: async (_orgId, contentId, query) => {
      const contentType = content.get(contentId) ?? null;
      const way = query.sort.direction === 'desc' ? -1 : 1;
      const rows: HolderRecord[] = assignments
        .filter((a) => a.contentId === contentId)
        .map((a) => ({
          profile: profileOf(orgUsers.get(a.orgUserId)!),
          roleKey: a.roleKey,
          contentId,
          contentType: a.contentType!,
          hasCommunityAccess: a.contentType === 'community' ? holdsGrant.has(a.orgUserId) : null,
        }))
        .sort((a, b) => byName(way)(a.profile, b.profile));
      return { ...pageOf(rows, query), contentType };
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
    countHolders: async (_orgId, key, level) =>
      assignments.filter(
        (a) =>
          a.roleKey === key &&
          (level === undefined ||
            (level === 'org' ? a.contentId === null : a.contentType === level)),
      ).length,
    holderCounts: async (_orgId, roleKeys) => {
      const out: Record<string, number> = {};
      for (const a of assignments.filter((x) => roleKeys.includes(x.roleKey))) {
        out[a.roleKey] = (out[a.roleKey] ?? 0) + 1;
      }
      return out;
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

  const details = (p: Person) => ({
    ...p,
    createdAt: now,
    updatedAt: now,
    image: null,
    displayName: null,
    headline: null,
    bio: null,
    imageAssetOrgId: null,
    imageAssetId: null,
  });
  const identity = {
    getUsersByIds: async (ids: string[]) =>
      ids.flatMap((id) => {
        const p = people.get(id);
        return p ? [details(p)] : [];
      }),
    getUserById: async (id: string) => people.get(id) ?? null,
    getUserByExternalId: async (id: string) =>
      [...people.values()].find((p) => p.externalId === id) ?? null,
    getUserByEmail: async (email: string) =>
      [...people.values()].find((p) => p.email === email) ?? null,
    getUsersByEmails: async (emails: string[]) =>
      [...people.values()].filter((p) =>
        emails.some((email) => email.toLowerCase() === p.email.toLowerCase()),
      ),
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
    createOrganization: vi.fn(),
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
    list: vi.fn(
      async (orgId: string, userExternalId: string, query: { page: number; pageSize: number }) => {
        const own = keys.filter((k) => k.orgId === orgId && k.userExternalId === userExternalId);
        return { rows: own, total: own.length, page: query.page, pageSize: query.pageSize };
      },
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
    listConnectedApps: vi.fn(async () => ({ rows: [], total: 0, page: 1, pageSize: 20 })),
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
      try {
        return await fn({
          organizations: repo,
          outbox: {
            append: async (e) => {
              events.push(...e);
            },
          },
        });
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
  const sessions = {
    stampActiveOrganization: vi.fn(async () => true),
    confirmEmail: vi.fn(async () => {}),
  };
  const service: OrganizationServiceImpl = new OrganizationServiceImpl({
    repo,
    apps: new OrgApps({ repo, reservedDomains: ['https://admin.platform.test'] }),
    people: guardedPeople,
    content: () => ({
      contentTypeOf: async (_orgId, id) => content.get(id) ?? null,
    }),
    images,
    fileUrls: { publicImage: (orgId, orgUserId, assetId) => `${orgId}/${orgUserId}/${assetId}` },
    uow,
    orgAdmin: () => orgAdmin,
    sessions: () => sessions,
    apiKeys: () => apiKeys,
    accounts: () => accounts,
    grants: () => ({
      holdsAnyGrant: async (_o, id) => holdsGrant.has(id),
      isCommunityMember: async () => true,
    }),
    mailer: { send },
    inviteUrls: { adminAppUrl: 'https://admin.test' },
    ...opts,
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
    sessions,
    events,
    orgAdmin,
    apiKeys,
    keys,
    accounts,
    send,
    apps,
    blocked,
    holdsGrant,
    person,
    actor,
    findByEmail,
  };
}

type World = ReturnType<typeof store>;

async function world(opts: Parameters<typeof store>[0] = {}) {
  const w = store(opts);
  await w.repo.create({ id: ORG, name: 'Spanish in 90 Days', slug: 'spanish', ownerId: 'usr_0' });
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
  const admin = await w.service.getRole('admin', owner);
  return w.service.createRole(
    {
      base: 'admin',
      name,
      levels: ['org'],
      permissions: Object.fromEntries(admin.permissions.map((p) => [p, held.includes(p)])),
    },
    owner,
  );
}

let s: Awaited<ReturnType<typeof world>>;
let w: World;
beforeEach(async () => {
  s = await world();
  w = s.w;
});

const HEADERS = { cookie: 'session=1' };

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
    await expect(w.service.updateRole('member', { name: 'Client' }, owner)).resolves.toMatchObject({
      name: 'Client',
    });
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
    expect(ta.key).toMatch(/^role_/);
    expect(ta.permissions).toEqual(['courses:read', 'courses:moderate', 'progress:read']);
    await w.service.assignRole(s.james.orgUser.id, 'crs_1', ta.key, owner);
    await expect(w.service.deleteRole(ta.key, owner)).rejects.toThrow(/held by 1 person/);
    await w.service.unassignRole(s.james.orgUser.id, 'crs_1', owner);
    await w.service.deleteRole(ta.key, owner);
    expect(w.storedRoles.some((r) => r.key === ta.key)).toBe(false);
  });

  it('pages, searches, filters and sorts the roles', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    const all = await w.service.listRoles({ page: 1, pageSize: 100 }, owner);
    const page = await w.service.listRoles({ page: 2, pageSize: 2 }, owner);
    expect(page.total).toBe(all.total);
    expect(page.rows.map((role) => role.key)).toEqual(all.rows.slice(2, 4).map((role) => role.key));
    const course = await w.service.listRoles({ page: 1, pageSize: 100, level: 'course' }, owner);
    expect(course.rows.length).toBeGreaterThan(0);
    expect(course.rows.every((role) => role.levels.includes('course'))).toBe(true);
    const team = await w.service.listRoles({ page: 1, pageSize: 100, team: false }, owner);
    expect(team.rows.every((role) => !role.team)).toBe(true);
    const notGivable = await w.service.listRoles({ page: 1, pageSize: 100, givable: false }, owner);
    expect(notGivable.rows.map((role) => role.key)).toEqual(['owner']);
    const found = await w.service.listRoles({ page: 1, pageSize: 100, search: 'INSTRUC' }, owner);
    expect(found.rows.map((role) => role.key)).toEqual(['instructor']);
    const byName = await w.service.listRoles({ page: 1, pageSize: 100, sort: '-name' }, owner);
    const names = byName.rows.map((role) => role.name);
    expect(names).toEqual(
      [...names].sort((a, b) => b.localeCompare(a, undefined, { sensitivity: 'base' })),
    );
    await w.service.assignRole(s.james.orgUser.id, 'crs_1', 'instructor', owner);
    await w.service.assignRole(s.emma.orgUser.id, 'crs_1', 'instructor', owner);
    const held = await w.service.listRoles({ page: 1, pageSize: 1, sort: '-holders' }, owner);
    expect(held.rows[0]).toMatchObject({ key: 'instructor', holders: 2 });
  });

  it('marks every role givable except the owner, on every role read and write', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    const { rows: roles } = await w.service.listRoles({ page: 1, pageSize: 100 }, owner);
    expect(roles.filter((role) => !role.givable).map((role) => role.key)).toEqual(['owner']);
    expect(roles.find((role) => role.key === 'member')?.givable).toBe(true);
    await expect(w.service.getRole('owner', owner)).resolves.toMatchObject({ givable: false });
    await expect(w.service.updateRole('owner', { name: 'Founder' }, owner)).resolves.toMatchObject({
      givable: false,
    });
    await expect(
      w.service.updateRole('instructor', { name: 'Tutor' }, owner),
    ).resolves.toMatchObject({ givable: true });
    await expect(w.service.resetRole('instructor', owner)).resolves.toMatchObject({
      givable: true,
    });
    await expect(
      w.service.createRole({ base: 'moderator', name: 'Host' }, owner),
    ).resolves.toMatchObject({ givable: true });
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
  it("pages a person's roles, their org role first", async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    await w.service.assignRole(s.james.orgUser.id, 'crs_1', 'instructor', owner);
    const first = await w.service.listAssignments(
      s.james.orgUser.id,
      { page: 1, pageSize: 1 },
      owner,
    );
    expect(first).toMatchObject({ total: 2, page: 1, pageSize: 1 });
    expect(first.rows).toEqual([
      expect.objectContaining({ roleKey: 'member', contentId: null, roleName: 'Member' }),
    ]);
    const second = await w.service.listAssignments(
      s.james.orgUser.id,
      { page: 2, pageSize: 1 },
      owner,
    );
    expect(second.rows).toEqual([
      expect.objectContaining({ roleKey: 'instructor', contentId: 'crs_1' }),
    ]);
  });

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
    await expect(w.service.setOrgRole(s.oliver.orgUser.id, 'member', emma)).resolves.toBeDefined();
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

  it('leaves the membership and keys when the removal is refused', async () => {
    w.blocked.add(s.oliver.orgUser.id);
    await expect(
      w.service.removePerson(s.oliver.orgUser.id, await w.actor(s.liam.orgUser.id)),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(w.orgAdmin.removeMembership).not.toHaveBeenCalled();
    expect(w.apiKeys.revokeAllFor).not.toHaveBeenCalled();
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
});

describe('invites', () => {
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

  it('offers only the roles whose every permission you hold somewhere', async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    await w.service.setOrgRole(s.james.orgUser.id, 'instructor', owner);
    const james = await w.actor(s.james.orgUser.id);
    const keys = (await w.service.listApiKeyRoles(FIRST_PAGE, james)).rows.map((role) => role.key);
    expect(keys).toContain('instructor');
    expect(keys).toContain('member');
    expect(keys).not.toContain('admin');
    expect(keys).not.toContain('owner');
    expect(
      (await w.service.listApiKeyRoles(FIRST_PAGE, owner)).rows.map((role) => role.key),
    ).toContain('owner');
    await expect(
      w.service.listApiKeyRoles(FIRST_PAGE, await w.actor(s.oliver.orgUser.id)),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("lists your keys with their role's current name", async () => {
    const owner = await w.actor(s.sarah.orgUser.id);
    await w.service.createApiKey({ name: 'CI', role: 'instructor' }, owner);
    await w.service.updateRole('instructor', { name: 'Tutor' }, owner);
    expect(await w.service.listApiKeys(FIRST_PAGE, owner)).toEqual({
      rows: [expect.objectContaining({ name: 'CI', role: { key: 'instructor', name: 'Tutor' } })],
      total: 1,
      page: 1,
      pageSize: 20,
    });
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
    await w.repo.create({ id: 'org_2', name: 'Other', slug: 'taken', ownerId: 'usr_x' });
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
      listRoles: () => w.service.listRoles(FIRST_PAGE, nobody),
      getRole: () => w.service.getRole('admin', nobody),
      updateRole: () => w.service.updateRole('instructor', { name: 'Tutor' }, nobody),
      createRole: () => w.service.createRole({ base: 'moderator', name: 'Host' }, nobody),
      resetRole: () => w.service.resetRole('instructor', nobody),
      deleteRole: () => w.service.deleteRole('instructor', nobody),
      listTeam: () => w.service.listTeam({ page: 1, pageSize: 20 }, nobody),
      listAssignments: () => w.service.listAssignments(s.james.orgUser.id, FIRST_PAGE, nobody),
      listAssignmentsOn: () =>
        w.service.listAssignmentsOn('crs_1', { page: 1, pageSize: 20 }, nobody),
      setOrgRole: () => w.service.setOrgRole(s.james.orgUser.id, 'member', nobody),
      assignRole: () => w.service.assignRole(s.james.orgUser.id, 'crs_1', 'instructor', nobody),
      unassignRole: () => w.service.unassignRole(s.james.orgUser.id, 'crs_1', nobody),
      removePerson: () => w.service.removePerson(s.james.orgUser.id, nobody),
      createInvite: () =>
        w.service.createInvite({ email: 'max@example.com' }, nobody, s.oliver.person.id),
      resendInvite: () => w.service.resendInvite(ivy, nobody, s.oliver.person.id),
      cancelInvite: () => w.service.cancelInvite(ivy, nobody),
      listApiKeys: () => w.service.listApiKeys(FIRST_PAGE, nobody),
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
    ).resolves.toMatchObject({ permissions: ['communities:moderate'] });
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

  it('creates the platform account once, an org it owns, and an Owner key for it', async () => {
    const p = store({ platform: PLATFORM });
    const first = await p.service.createPlatformOrganization({
      name: "Sarah's Yoga",
      slug: 'sarahs-yoga',
      metadata: { plan: 'pro' },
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

    const second = await p.service.createPlatformOrganization({ name: 'Emma Art' });
    expect(second.organization.slug).toMatch(/^emma-art-[a-z0-9]{6}$/);
    expect(p.accounts.createAccount).toHaveBeenCalledTimes(1);
    expect(second.apiKey.name).toBe('Platform');
    expect(second.organization.metadata).toEqual({});
  });

  it('creates another key only in an org the platform account belongs to', async () => {
    const p = store({ platform: PLATFORM });
    const { organization } = await p.service.createPlatformOrganization({
      name: 'Yoga',
      slug: 'yoga',
    });
    await expect(p.service.createPlatformApiKey(organization.id, 'Rotated')).resolves.toMatchObject(
      { name: 'Rotated', role: { key: 'owner' } },
    );
    await p.repo.create({ id: 'org_other', name: 'Other', slug: 'other', ownerId: 'usr_x' });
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
    });
    await expect(p.service.getPlatformOrganization('yoga')).resolves.toEqual(organization);
    await p.repo.create({ id: 'org_other', name: 'Other', slug: 'other', ownerId: 'usr_x' });
    await expect(p.service.getPlatformOrganization('other')).rejects.toBeInstanceOf(NotFoundError);
    const account = [...p.people.values()].find((x) => x.email === 'platform@example.test')!;
    await p.service.addOrgUser({ orgId: 'org_other', userId: account.id });
    await expect(p.service.getPlatformOrganization('other')).rejects.toBeInstanceOf(NotFoundError);
    await expect(p.service.getPlatformOrganization('missing')).rejects.toBeInstanceOf(
      NotFoundError,
    );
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
    await w.repo.create({ id: GLOBEX, name: 'Globex', slug: 'globex', ownerId: 'usr_0' });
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

    it("describes on an app's domain only an invite to that app's organization", async () => {
      await w.repo.upsertPendingInvite(ORG, {
        email: 'ivy@example.com',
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
      await logged.w.repo.create({ id: GLOBEX, name: 'Globex', slug: 'globex', ownerId: 'usr_0' });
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
  async function invitedInstructor() {
    const ivy = await w.person('Ivy', { status: 'invited' });
    ivy.person.lastName = 'Moore';
    await w.repo.upsertPendingInvite(ORG, {
      email: 'IVY@example.com',
      roleKey: 'instructor',
      invitedBy: s.sarah.person.id,
      tokenHash: 'hash_ivy',
      expiresAt: new Date('2026-02-01T00:00:00Z'),
    });
    return ivy;
  }

  it('give an active person their profile and an invited one only the email on the invite', async () => {
    const ivy = await invitedInstructor();
    const profiles = await w.service.getOrgUserProfilesByIds(ORG, [
      ivy.orgUser.id,
      s.james.orgUser.id,
      'orm_missing',
    ]);
    expect(profiles).toEqual([
      expect.objectContaining({
        id: ivy.orgUser.id,
        status: 'invited',
        email: 'IVY@example.com',
        firstName: null,
        lastName: null,
        displayName: null,
      }),
      expect.objectContaining({
        id: s.james.orgUser.id,
        status: 'active',
        email: 'james@example.com',
        firstName: 'James',
      }),
    ]);
    await expect(w.service.getOrgUserProfilesByIds(ORG, [])).resolves.toEqual([]);
  });

  it('find org users by their user ids', async () => {
    await expect(
      w.service.getOrgUsersByUserIds(ORG, [s.james.person.id, 'usr_missing', s.james.person.id]),
    ).resolves.toEqual([s.james.orgUser]);
  });

  it('find org users by their email, in any case, and nobody outside the organization', async () => {
    const ivy = await invitedInstructor();
    await expect(
      w.service.getOrgUsersByEmails(ORG, [
        'JAMES@example.com',
        'ivy@example.com',
        'nobody@example.com',
      ]),
    ).resolves.toEqual(
      expect.arrayContaining([
        s.james.orgUser,
        expect.objectContaining({ id: ivy.orgUser.id, status: 'invited' }),
      ]),
    );
    await expect(w.service.getOrgUsersByEmails(ORG, [])).resolves.toEqual([]);
    await expect(
      w.service.getOrgUsersByEmails('org_other', ['james@example.com']),
    ).resolves.toEqual([]);
  });

  it('page the team, with titles from content and the invited role for invited people', async () => {
    const ivy = await invitedInstructor();
    await w.roles.setItemRole(ORG, s.james.orgUser.id, 'crs_1', 'course', 'instructor', 'system');
    const owner = await w.actor(s.sarah.orgUser.id);
    const page = await w.service.listTeam({ page: 1, pageSize: 2 }, owner);
    expect(page.total).toBe(4);
    expect(page.rows.map((row) => row.firstName)).toEqual(['James', 'Liam']);
    expect(page.rows[0]?.items).toEqual([
      {
        contentId: 'crs_1',
        contentType: 'course',
        title: 'Spanish Basics',
        roleKey: 'instructor',
        roleName: 'Instructor',
      },
    ]);
    const last = await w.service.listTeam({ page: 2, pageSize: 2 }, owner);
    expect(last.rows.map((row) => [row.id, row.email, row.orgRole.key, row.status])).toEqual([
      [s.sarah.orgUser.id, 'sarah@example.com', 'owner', 'active'],
      [ivy.orgUser.id, 'IVY@example.com', 'instructor', 'invited'],
    ]);
    expect(last.rows[1]).toMatchObject({ firstName: null, joinedAt: null });
    expect(last.rows[1]?.invitedAt).not.toBeNull();
    const instructors = await w.service.listTeam(
      { page: 1, pageSize: 20, roleKey: ['instructor'], sort: '-name' },
      owner,
    );
    expect(instructors.rows.map((row) => row.id)).toEqual([s.james.orgUser.id, ivy.orgUser.id]);
    const byRole = await w.service.listTeam({ page: 1, pageSize: 20, sort: 'role' }, owner);
    expect(byRole.rows.map((row) => row.orgRole.name)).toEqual([
      'Admin',
      'Instructor',
      'Member',
      'Owner',
    ]);
  });

  it('name role holders and say on a community whether each can open it', async () => {
    await w.roles.setItemRole(ORG, s.emma.orgUser.id, 'cmy_1', 'community', 'moderator', 'system');
    await w.roles.setItemRole(ORG, s.james.orgUser.id, 'cmy_1', 'community', 'moderator', 'system');
    w.holdsGrant.add(s.emma.orgUser.id);
    const owner = await w.actor(s.sarah.orgUser.id);
    const holders = await w.service.listAssignmentsOn('cmy_1', { page: 1, pageSize: 20 }, owner);
    expect(holders.total).toBe(2);
    expect(
      holders.rows.map((row) => [row.person.firstName, row.person.email, row.hasCommunityAccess]),
    ).toEqual([
      ['Emma', 'emma@example.com', true],
      ['James', 'james@example.com', false],
    ]);
    const reversed = await w.service.listAssignmentsOn(
      'cmy_1',
      { page: 1, pageSize: 1, sort: '-name' },
      owner,
    );
    expect(reversed.rows.map((row) => row.person.firstName)).toEqual(['James']);
    expect(reversed.total).toBe(2);
  });

  it('resolve the caller from the person identity names, then the org facts', async () => {
    const externalId = w.people.get(s.james.orgUser.userId)!.externalId!;
    const callerFacts = vi.spyOn(w.roles, 'callerFacts');
    await w.service.resolveCaller(
      [...w.orgs.values()].find((o) => o.id === ORG)!.externalId!,
      externalId,
    );
    expect(callerFacts).toHaveBeenCalledWith(expect.any(String), s.james.orgUser.userId);
  });
});

describe('people lists read in one query', () => {
  const profile = (id: string, over: Partial<OrgUserProfile> = {}): OrgUserProfile => ({
    id,
    status: 'active',
    firstName: null,
    lastName: null,
    email: `${id}@example.com`,
    image: null,
    displayName: null,
    headline: null,
    bio: null,
    imageAssetOrgId: null,
    imageAssetId: null,
    ...over,
  });
  const student = (id: string, over: Partial<OrgUserProfile> = {}) => ({
    ...profile(id, over),
    joinedAt: '2026-01-01T00:00:00.000Z',
    entitlementCount: 1,
    avgProgress: 40,
    lastActivityAt: null,
    assignments: [
      {
        roleKey: 'instructor',
        contentId: 'crs_1',
        contentType: 'course' as const,
        title: 'Spanish Basics',
      },
    ],
  });

  it('lists students with people:read, the item roles resolved from the roles the query read', async () => {
    const studentPage = vi.spyOn(w.repo, 'studentPage').mockResolvedValue({
      rows: [student('ou_james', { firstName: 'James' })],
      total: 1,
      ...FIRST_PAGE,
      storedRoles: [
        {
          key: 'instructor',
          name: 'Tutor',
          description: null,
          base: 'instructor',
          levels: null,
          permissions: {},
          team: null,
        },
      ],
    });
    const reader = actorWith({ orgId: ORG, org: ['people:read'] });
    const page = await w.service.listStudents(
      { ...FIRST_PAGE, search: 'jam', sort: '-name' },
      reader,
    );
    expect(studentPage).toHaveBeenCalledWith(ORG, {
      ...FIRST_PAGE,
      search: 'jam',
      sort: '-name',
      students: true,
      memberRoleKey: 'member',
    });
    expect(page).toEqual({
      rows: [
        {
          id: 'ou_james',
          firstName: 'James',
          lastName: null,
          email: 'ou_james@example.com',
          image: null,
          entitlementCount: 1,
          avgProgress: 40,
          status: 'active',
          joinedAt: '2026-01-01T00:00:00.000Z',
          lastActivityAt: null,
          items: [
            {
              contentId: 'crs_1',
              contentType: 'course',
              title: null,
              roleKey: 'instructor',
              roleName: 'Tutor',
            },
          ],
        },
      ],
      total: 1,
      ...FIRST_PAGE,
    });
    const titled = actorWith({ orgId: ORG, org: ['people:read', 'courses:read'] });
    const one = await w.service.getStudent('ou_james', titled);
    expect(one.items[0]?.title).toBe('Spanish Basics');
    expect(studentPage).toHaveBeenLastCalledWith(ORG, {
      page: 1,
      pageSize: 1,
      students: false,
      memberRoleKey: 'member',
      id: 'ou_james',
    });
  });

  it('refuses students without people:read and grant candidates without access:read, and 404s a missing product or student', async () => {
    const studentPage = vi.spyOn(w.repo, 'studentPage').mockResolvedValue(null);
    const people = actorWith({ orgId: ORG, org: ['people:read'] });
    const access = actorWith({ orgId: ORG, org: ['access:read'] });
    const granter = actorWith({ orgId: ORG, org: ['people:read', 'access:read'] });
    await expect(w.service.listStudents(FIRST_PAGE, access)).rejects.toThrow(ForbiddenError);
    await expect(
      w.service.listStudents({ ...FIRST_PAGE, withoutAccessTo: 'crs_1' }, people),
    ).rejects.toThrow(ForbiddenError);
    await expect(w.service.getStudent('ou_james', access)).rejects.toThrow(ForbiddenError);
    expect(studentPage).not.toHaveBeenCalled();
    await expect(
      w.service.listStudents({ ...FIRST_PAGE, withoutAccessTo: 'crs_9' }, granter),
    ).rejects.toThrow(NotFoundError);
    await expect(w.service.getStudent('ou_none', granter)).rejects.toThrow(NotFoundError);
  });

  it('lists the people who hold a community with access:read, each team or not and whether they open every space', async () => {
    const page = vi.spyOn(w.repo, 'communityMemberPage').mockResolvedValue({
      rows: [
        {
          profile: profile('ou_emma', { firstName: 'Emma' }),
          assignments: [{ roleKey: 'moderator', contentId: 'cmy_1', contentType: 'community' }],
          opensEverySpace: true,
        },
        { profile: profile('ou_oliver'), assignments: [], opensEverySpace: false },
      ],
      total: 2,
      ...FIRST_PAGE,
    });
    const reader = actorWith({ orgId: ORG, org: ['access:read'] });
    const listed = await w.service.listCommunityMembers(
      'cmy_1',
      { ...FIRST_PAGE, notInSpace: 'spc_1' },
      reader,
    );
    expect(
      listed.rows.map(({ id, team, roleName, opensEverySpace }) => [
        id,
        team,
        roleName,
        opensEverySpace,
      ]),
    ).toEqual([
      ['ou_emma', true, 'Moderator', true],
      ['ou_oliver', false, null, false],
    ]);
    expect(page.mock.lastCall?.[2]).toMatchObject({
      notInSpace: 'spc_1',
      openers: {
        readers: { org: expect.arrayContaining(['owner', 'admin']) },
        moderators: { item: expect.arrayContaining(['moderator']) },
      },
    });
    await expect(
      w.service.listCommunityMembers(
        'cmy_1',
        FIRST_PAGE,
        actorWith({ orgId: ORG, content: { cmy_1: ['communities:read'] } }),
      ),
    ).rejects.toThrow(ForbiddenError);
    page.mockResolvedValueOnce('space');
    await expect(
      w.service.listCommunityMembers('cmy_1', { ...FIRST_PAGE, notInSpace: 'spc_x' }, reader),
    ).rejects.toThrow(NotFoundError);
    page.mockResolvedValueOnce(null);
    await expect(w.service.listCommunityMembers('cmy_9', FIRST_PAGE, reader)).rejects.toThrow(
      NotFoundError,
    );
  });

  it('lists the community directory to a member by the name shown, with the image only from this organization', async () => {
    const page = vi.spyOn(w.repo, 'directoryPage').mockResolvedValue({
      rows: [
        {
          profile: profile('ou_emma', {
            firstName: 'Emma',
            displayName: 'Em',
            headline: 'Teacher',
            imageAssetOrgId: ORG,
            imageAssetId: 'ast_1',
          }),
          assignments: [{ roleKey: 'moderator', contentId: 'cmy_1', contentType: 'community' }],
        },
        {
          profile: profile('ou_oliver', {
            firstName: 'Oliver',
            lastName: 'Stone',
            imageAssetOrgId: 'org_other',
            imageAssetId: 'ast_2',
          }),
          assignments: [],
        },
      ],
      total: 2,
      ...FIRST_PAGE,
    });
    const member = actorWith({ orgId: ORG });
    const listed = await w.service.listCommunityDirectory(
      'cmy_1',
      { ...FIRST_PAGE, sort: '-name' },
      member,
    );
    expect(listed.rows).toEqual([
      {
        orgUserId: 'ou_emma',
        displayName: 'Em',
        headline: 'Teacher',
        bio: null,
        imageAssetId: 'ast_1',
        imageUrl: `${ORG}/ou_emma/ast_1`,
        team: true,
        roleName: 'Moderator',
        opensEverySpace: true,
      },
      {
        orgUserId: 'ou_oliver',
        displayName: 'Oliver Stone',
        headline: null,
        bio: null,
        imageAssetId: null,
        imageUrl: null,
        team: false,
        roleName: null,
        opensEverySpace: false,
      },
    ]);
    expect(page.mock.lastCall?.[2]).toMatchObject({
      sort: '-name',
      readers: { org: expect.arrayContaining(['owner', 'admin']) },
    });
    page.mockResolvedValueOnce(null);
    await expect(w.service.listCommunityDirectory('cmy_9', FIRST_PAGE, member)).rejects.toThrow(
      NotFoundError,
    );
  });
});
