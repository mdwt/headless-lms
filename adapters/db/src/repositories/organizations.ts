// organizations — Drizzle repository (implements the core outbound port).
import { and, asc, count, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type {
  ActorFacts,
  AssignmentRow,
  CallerFacts,
  CreateOrgUserInput,
  Invite,
  NewInviteRow,
  NewOrganizationRow,
  Organization,
  OrganizationMetadata,
  OrganizationsRepository,
  OrgUser,
  OrgUsersQuery,
  Page,
  PersonRolesQuery,
  StoredOrgRole,
  CommunityMemberPageQuery,
  CommunityMemberRecord,
  DirectoryPageQuery,
  DirectoryRecord,
  HolderPageQuery,
  HolderRecord,
  StudentPageQuery,
  StudentRecord,
  TeamPageQuery,
  TeamRecord,
  UpdateOrganizationInput,
  UpdateOrgUserInput,
} from "@headless-lms/core/organizations";
import type {
  App,
  AppsQuery,
  ContentType,
  RoleAssignment,
  UpdateAppInput,
} from "@headless-lms/core/types";
import { parseSort } from "@headless-lms/core/schemas";
import { contains } from "./contains.js";
import { apps, invites, organizations, orgUsers } from "../schema/organizations.js";
import type { Logger } from "@headless-lms/core/shared/ports";
import { noopLogger } from "@headless-lms/core/shared/logger";
import { ConflictError, InvalidInputError } from "@headless-lms/core/shared/errors";
import { isUniqueViolation, pgErrorFields, translateDbErrors } from "./pg-errors.js";
import * as roles from "./organizations/roles.js";
import * as settings from "./organizations/settings.js";
import { findInvitesByEmails, findOrgUsers, teamPage } from "./organizations/people.js";
import { communityMemberPage, directoryPage, studentPage } from "./organizations/lists.js";

const APP_TAKEN: Record<string, { code: string; message: string }> = {
  apps_domain_uq: { code: "domain_taken", message: "That domain is already in use" },
  apps_org_slug_uq: { code: "slug_taken", message: "That slug is already in use" },
  apps_courses_uq: {
    code: "courses_taken",
    message: "The organization already has an app that serves courses",
  },
  apps_community_uq: {
    code: "community_taken",
    message: "The organization already has an app that serves the community",
  },
};

function refusedApp(err: unknown): unknown {
  const pg = pgErrorFields(err);
  if (pg?.code === "23514" && pg.constraint === "apps_serves_ck") {
    return Object.assign(new InvalidInputError("An app serves courses, the community, or both"), {
      cause: err,
    });
  }
  const taken = pg?.code === "23505" && pg.constraint ? APP_TAKEN[pg.constraint] : undefined;
  return taken ? Object.assign(new ConflictError(taken.message, taken.code), { cause: err }) : err;
}

const INVITE_STATUSES = ["pending", "accepted", "rejected", "canceled"] as const;
type InviteStatus = (typeof INVITE_STATUSES)[number];
const toStatus = (s: string): InviteStatus =>
  (INVITE_STATUSES as readonly string[]).includes(s) ? (s as InviteStatus) : "pending";

function toInvite(row: typeof invites.$inferSelect): Invite {
  return {
    id: row.id,
    orgId: row.orgId,
    email: row.email,
    roleKey: row.roleKey,
    status: row.status,
    invitedBy: row.invitedBy,
    tokenHash: row.tokenHash,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class DrizzleOrganizationsRepository implements OrganizationsRepository {
  constructor(
    private readonly db: NodePgDatabase,
    private readonly logger: Logger = noopLogger,
  ) {}

  async create(input: NewOrganizationRow): Promise<Organization> {
    const [row] = await this.db
      .insert(organizations)
      .values({
        externalId: input.externalId,
        name: input.name,
        slug: input.slug,
        ownerId: input.ownerId,
        id: input.id,
      })
      .returning();
    if (!row) {
      throw new Error("failed to insert organization");
    }
    return row!;
  }

  async update(id: string, input: UpdateOrganizationInput): Promise<Organization | null> {
    const [row] = await this.db
      .update(organizations)
      .set({ name: input.name, slug: input.slug })
      .where(eq(organizations.id, id))
      .returning();
    return row ?? null;
  }

  async delete(id: string): Promise<Organization> {
    const [row] = await this.db.delete(organizations).where(eq(organizations.id, id)).returning();

    if (!row) {
      throw new Error("failed to delete organization");
    }
    return row;
  }

  async findById(id: string): Promise<Organization | null> {
    const [row] = await this.db.select().from(organizations).where(eq(organizations.id, id));
    return row ?? null;
  }

  async listIds(): Promise<string[]> {
    const rows = await this.db
      .select({ id: organizations.id })
      .from(organizations)
      .orderBy(asc(organizations.id));
    return rows.map((row) => row.id);
  }

  async findByExternalId(externalId: string): Promise<Organization | null> {
    const [row] = await this.db
      .select()
      .from(organizations)
      .where(eq(organizations.externalId, externalId))
      .limit(1);
    return row ?? null;
  }

  async setMetadata(id: string, metadata: OrganizationMetadata): Promise<Organization> {
    const [row] = await this.db
      .update(organizations)
      .set({ metadata })
      .where(eq(organizations.id, id))
      .returning();
    if (!row) {
      throw new Error("failed to update organization");
    }
    return row;
  }

  findSettings(orgId: string, scopeId: string): Promise<Record<string, unknown> | null> {
    return settings.findSettings(this.db, orgId, scopeId);
  }

  patchSettings(
    orgId: string,
    scopeId: string,
    patch: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return settings.patchSettings(this.db, orgId, scopeId, patch);
  }

  async findBySlug(slug: string): Promise<Organization | null> {
    const [row] = await this.db
      .select()
      .from(organizations)
      .where(eq(organizations.slug, slug))
      .limit(1);
    return row ?? null;
  }

  async upsertPendingInvite(orgId: string, input: NewInviteRow): Promise<Invite> {
    const [row] = await this.db
      .insert(invites)
      .values({
        orgId,
        email: input.email,
        roleKey: input.roleKey,
        status: "pending",
        invitedBy: input.invitedBy,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
      })
      .onConflictDoUpdate({
        target: [invites.orgId, invites.email],
        targetWhere: sql`${invites.status} = 'pending'`,
        set: {
          roleKey: input.roleKey,
          invitedBy: input.invitedBy,
          tokenHash: input.tokenHash,
          expiresAt: input.expiresAt,
        },
      })
      .returning();
    if (!row) {
      throw new Error("failed to upsert invite");
    }
    return toInvite(row);
  }

  async setInviteStatus(orgId: string, id: string, status: string): Promise<Invite | null> {
    const [row] = await this.db
      .update(invites)
      .set({ status: toStatus(status) })
      .where(and(eq(invites.orgId, orgId), eq(invites.id, id)))
      .returning();
    return row ? toInvite(row) : null;
  }

  async setInviteRole(
    orgId: string,
    id: string,
    roleKey: string,
    invitedBy: string,
  ): Promise<Invite | null> {
    const [row] = await this.db
      .update(invites)
      .set({ roleKey, invitedBy })
      .where(and(eq(invites.orgId, orgId), eq(invites.id, id), eq(invites.status, "pending")))
      .returning();
    return row ? toInvite(row) : null;
  }

  async findInviteByTokenHash(tokenHash: string): Promise<Invite | null> {
    const [row] = await this.db
      .select()
      .from(invites)
      .where(eq(invites.tokenHash, tokenHash))
      .limit(1);
    return row ? toInvite(row) : null;
  }

  async findPendingInvite(orgId: string, email: string): Promise<Invite | null> {
    const [row] = await this.db
      .select()
      .from(invites)
      .where(
        and(
          eq(invites.orgId, orgId),
          sql`lower(${invites.email}) = lower(${email})`,
          eq(invites.status, "pending"),
        ),
      )
      .limit(1);
    return row ? toInvite(row) : null;
  }

  findInvitesByEmails(orgId: string, emails: string[]): Promise<Invite[]> {
    return findInvitesByEmails(this.db, orgId, emails);
  }

  async setInviteToken(
    orgId: string,
    id: string,
    tokenHash: string,
    expiresAt: Date,
    invitedBy: string,
  ): Promise<Invite | null> {
    const [row] = await this.db
      .update(invites)
      .set({ tokenHash, expiresAt, invitedBy })
      .where(and(eq(invites.orgId, orgId), eq(invites.id, id), eq(invites.status, "pending")))
      .returning();
    return row ? toInvite(row) : null;
  }

  async findOrgUser(orgId: string, userId: string): Promise<OrgUser | null> {
    const [row] = await this.db
      .select()
      .from(orgUsers)
      .where(and(eq(orgUsers.orgId, orgId), eq(orgUsers.userId, userId)))
      .limit(1);
    return row ?? null;
  }

  async findOrgUsersByUser(userId: string): Promise<OrgUser[]> {
    const rows = await this.db
      .select()
      .from(orgUsers)
      .where(eq(orgUsers.userId, userId))
      .orderBy(orgUsers.createdAt);
    return rows;
  }

  async findOrgUserById(orgId: string, id: string): Promise<OrgUser | null> {
    const [row] = await this.db
      .select()
      .from(orgUsers)
      .where(and(eq(orgUsers.orgId, orgId), eq(orgUsers.id, id)))
      .limit(1);
    return row ?? null;
  }

  async findOrgUsersByIds(orgId: string, ids: string[]): Promise<OrgUser[]> {
    if (ids.length === 0) {
      return [];
    }
    const rows = await this.db
      .select()
      .from(orgUsers)
      .where(and(eq(orgUsers.orgId, orgId), inArray(orgUsers.id, ids)));
    return rows;
  }

  findOrgUsers(orgId: string, filter: OrgUsersQuery): Promise<OrgUser[]> {
    return findOrgUsers(this.db, orgId, filter);
  }

  teamPage(orgId: string, query: TeamPageQuery): Promise<Page<TeamRecord>> {
    return teamPage(this.db, orgId, query);
  }

  studentPage(
    orgId: string,
    query: StudentPageQuery,
  ): Promise<(Page<StudentRecord> & { storedRoles: StoredOrgRole[] }) | null> {
    return studentPage(this.db, orgId, query);
  }

  communityMemberPage(
    orgId: string,
    communityId: string,
    query: CommunityMemberPageQuery,
  ): Promise<Page<CommunityMemberRecord> | null | "space"> {
    return communityMemberPage(this.db, orgId, communityId, query);
  }

  directoryPage(
    orgId: string,
    communityId: string,
    query: DirectoryPageQuery,
  ): Promise<Page<DirectoryRecord> | null> {
    return directoryPage(this.db, orgId, communityId, query);
  }

  async createOrgUser(input: CreateOrgUserInput): Promise<OrgUser> {
    try {
      const [row] = await this.db
        .insert(orgUsers)
        .values({
          orgId: input.orgId,
          userId: input.userId,
          status: input.status ?? "active",
        })
        .returning();
      if (!row) {
        throw new Error("failed to insert org user");
      }
      return row;
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictError("That account already belongs to this organization");
      }
      throw err;
    }
  }

  async updateOrgUser(
    orgId: string,
    id: string,
    patch: UpdateOrgUserInput,
  ): Promise<OrgUser | null> {
    const [row] = await this.db
      .update(orgUsers)
      .set({
        ...(patch.status !== undefined && { status: patch.status }),
      })
      .where(and(eq(orgUsers.orgId, orgId), eq(orgUsers.id, id)))
      .returning();
    return row ?? null;
  }

  async deleteOrgUser(orgId: string, id: string): Promise<OrgUser | null> {
    try {
      const [row] = await this.db
        .delete(orgUsers)
        .where(and(eq(orgUsers.orgId, orgId), eq(orgUsers.id, id)))
        .returning();
      return row ?? null;
    } catch (err) {
      if (pgErrorFields(err)?.code === "23503") {
        throw Object.assign(
          new ConflictError(
            "This person has written posts, comments or messages and cannot be deleted",
          ),
          { cause: err },
        );
      }
      throw err;
    }
  }

  async createApp(app: App): Promise<App> {
    try {
      const [row] = await this.db.insert(apps).values(app).returning();
      if (!row) {
        throw new Error("failed to insert app");
      }
      return row;
    } catch (err) {
      throw refusedApp(err);
    }
  }

  async listApps(orgId: string): Promise<App[]> {
    return this.db
      .select()
      .from(apps)
      .where(eq(apps.orgId, orgId))
      .orderBy(desc(apps.courses), asc(apps.id));
  }

  async listAppPage(orgId: string, query: AppsQuery): Promise<Page<App>> {
    const conditions: SQL[] = [eq(apps.orgId, orgId)];
    const search = query.search?.trim();
    if (search) {
      const match = or(contains(apps.name, search), contains(apps.domain, search));
      if (match) {
        conditions.push(match);
      }
    }
    const where = and(...conditions);
    const { field, direction } = parseSort(query.sort ?? "name");
    const order = direction === "desc" ? desc : asc;
    const column = { name: apps.name, domain: apps.domain }[field];
    const [rows, [totalRow]] = await Promise.all([
      this.db
        .select()
        .from(apps)
        .where(where)
        .orderBy(order(column), order(apps.id))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ value: count() }).from(apps).where(where),
    ]);
    return { rows, total: totalRow?.value ?? 0, page: query.page, pageSize: query.pageSize };
  }

  async findAppByDomain(domain: string): Promise<App | null> {
    const [row] = await this.db.select().from(apps).where(eq(apps.domain, domain)).limit(1);
    return row ?? null;
  }

  async updateApp(orgId: string, id: string, patch: UpdateAppInput): Promise<App | null> {
    const changes = {
      ...(patch.name !== undefined && { name: patch.name }),
      ...(patch.slug !== undefined && { slug: patch.slug }),
      ...(patch.domain !== undefined && { domain: patch.domain }),
      ...(patch.courses !== undefined && { courses: patch.courses }),
      ...(patch.community !== undefined && { community: patch.community }),
    };
    if (Object.keys(changes).length === 0) {
      const [row] = await this.db
        .select()
        .from(apps)
        .where(and(eq(apps.orgId, orgId), eq(apps.id, id)))
        .limit(1);
      return row ?? null;
    }
    try {
      const [row] = await this.db
        .update(apps)
        .set(changes)
        .where(and(eq(apps.orgId, orgId), eq(apps.id, id)))
        .returning();
      return row ?? null;
    } catch (err) {
      throw refusedApp(err);
    }
  }

  async deleteApp(orgId: string, id: string): Promise<App | null> {
    const [row] = await this.db
      .delete(apps)
      .where(and(eq(apps.orgId, orgId), eq(apps.id, id)))
      .returning();
    return row ?? null;
  }

  actorFacts(orgId: string, orgUserId: string): Promise<ActorFacts | null> {
    return roles.actorFacts(this.db, orgId, orgUserId);
  }

  callerFacts(authOrgId: string, userId: string | null): Promise<CallerFacts | null> {
    return roles.callerFacts(this.db, authOrgId, userId);
  }

  storedRoles(orgId: string): Promise<StoredOrgRole[]> {
    return roles.storedRoles(this.db, orgId);
  }

  saveStoredRole(orgId: string, role: StoredOrgRole): Promise<void> {
    return roles.saveStoredRole(this.db, orgId, role);
  }

  deleteStoredRole(orgId: string, key: string): Promise<boolean> {
    return roles.deleteStoredRole(this.db, orgId, key);
  }

  assignmentsOf(orgId: string, orgUserId: string): Promise<RoleAssignment[]> {
    return roles.assignmentsOf(this.db, orgId, orgUserId);
  }

  assignmentPageOf(
    orgId: string,
    orgUserId: string,
    query: PersonRolesQuery & { defaultOrgRole: string },
  ): Promise<Page<AssignmentRow>> {
    return roles.assignmentPageOf(this.db, orgId, orgUserId, query);
  }

  assignmentsOfMany(orgId: string, orgUserIds: string[]): Promise<Map<string, AssignmentRow[]>> {
    return roles.assignmentsOfMany(this.db, orgId, orgUserIds);
  }

  holderPage(
    orgId: string,
    contentId: string,
    query: HolderPageQuery,
  ): Promise<Page<HolderRecord> & { contentType: ContentType | null }> {
    return roles.holderPage(this.db, orgId, contentId, query);
  }

  holdersOf(orgId: string, roleKeys: string[], contentId?: string): Promise<string[]> {
    return roles.holdersOf(this.db, orgId, roleKeys, contentId);
  }

  setOrgRole(
    orgId: string,
    orgUserId: string,
    roleKey: string | null,
    assignedBy: string,
  ): Promise<void> {
    return roles.setOrgRole(this.db, orgId, orgUserId, roleKey, assignedBy);
  }

  setItemRole(
    orgId: string,
    orgUserId: string,
    contentId: string,
    contentType: ContentType,
    roleKey: string,
    assignedBy: string,
  ): Promise<void> {
    return roles.setItemRole(
      this.db,
      orgId,
      orgUserId,
      contentId,
      contentType,
      roleKey,
      assignedBy,
    );
  }

  removeItemRole(
    orgId: string,
    orgUserId: string,
    contentId: string,
  ): Promise<RoleAssignment | null> {
    return roles.removeItemRole(this.db, orgId, orgUserId, contentId);
  }

  countHolders(orgId: string, roleKey: string, contentType?: ContentType | "org"): Promise<number> {
    return roles.countHolders(this.db, orgId, roleKey, contentType);
  }

  holderCounts(orgId: string, roleKeys: string[]): Promise<Record<string, number>> {
    return roles.holderCounts(this.db, orgId, roleKeys);
  }

  ownerOrgUserId(orgId: string): Promise<string | null> {
    return roles.ownerOrgUserId(this.db, orgId);
  }

  roleKeyUsage(): Promise<
    { orgId: string; roleKey: string; level: string; count: number; stored: boolean }[]
  > {
    return roles.roleKeyUsage(this.db);
  }

  lock(keys: string[]): Promise<void> {
    return roles.lock(this.db, keys);
  }
}
translateDbErrors(DrizzleOrganizationsRepository);
