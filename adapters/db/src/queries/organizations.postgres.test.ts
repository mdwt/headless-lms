import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { createFileUrls } from "@headless-lms/core/assets";
import {
  ALL_PERMISSIONS,
  ORGANIZATION_SETTINGS_NAMESPACE,
  orgRoleSet,
  type RolesScope,
} from "@headless-lms/core/organizations";
import {
  appListItemSchema,
  notificationCategoryListInUseSchema,
  organizationDetailSchema,
  personDetailSchema,
  personListItemSchema,
  roleDetailSchema,
  roleHolderListItemSchema,
} from "@headless-lms/core/schemas";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import { genId } from "@headless-lms/core/shared/id";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type { PeopleQuery, PeopleSort, Permission, PersonListItem } from "@headless-lms/core/types";
import { runMigrations } from "../migrate.js";
import { DrizzleProgressQueries } from "./progress.js";
import { DrizzleOrganizationsQueries } from "./organizations.js";
import { personBadge } from "./organizations/sql.js";
import { categoryLists, DEFAULT_CATEGORIES } from "./testing.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("organizations queries on Postgres", () => {
  let pool: pg.Pool;
  let queries: DrizzleOrganizationsQueries;
  const org = genId("organization");
  const elsewhere = genId("organization");
  const run = genId("user").slice(-8).toLowerCase();
  const emailOf = (name: string) => `${name}.${run}@example.com`;
  const scope: QueryScope = { orgId: org, viewerId: "ou_viewer" };
  const everyRole: RolesScope = { ...scope, grantable: null };
  const coach = "role_coach";
  const people = {
    sarah: genId("orgUser"),
    james: genId("orgUser"),
    emma: genId("orgUser"),
    oliver: genId("orgUser"),
    liam: genId("orgUser"),
    isla: genId("orgUser"),
    noah: genId("orgUser"),
    ruby: genId("orgUser"),
  };
  const outsider = genId("orgUser");
  const items = {
    basics: genId("course"),
    grammar: genId("course"),
    soon: genId("course"),
    old: genId("course"),
    cohort: genId("community"),
    draft: genId("community"),
  };
  const photo = genId("asset");
  const fileUrls = createFileUrls((key) => `https://cdn.test/${key}`);
  let owner: string;

  const invitedBefore = "2025-12-01T09:00:00Z";

  async function person(
    orgId: string,
    orgUserId: string,
    name: string,
    names: [string | null, string | null],
    status: "active" | "invited" = "active",
    joinedAt = "2026-01-01T09:00:00Z",
  ): Promise<string> {
    const userId = genId("user");
    await pool.query(
      "insert into users (id, external_id, email, first_name, last_name) values ($1, $2, $3, $4, $5)",
      [userId, `ba_${userId}`, emailOf(name), names[0], names[1]],
    );
    await pool.query(
      "insert into org_users (org_id, id, user_id, status, created_at, updated_at) values ($1, $2, $3, $4, $5, $6)",
      [orgId, orgUserId, userId, status, invitedBefore, joinedAt],
    );
    return userId;
  }

  async function invite(
    email: string,
    role: string,
    status: "pending" | "canceled" = "pending",
    createdAt = "2026-03-01T09:00:00Z",
  ): Promise<void> {
    await pool.query(
      "insert into invites (org_id, id, email, role, status, invited_by, created_at) values ($1, $2, $3, $4, $5, $6, $7)",
      [org, genId("invite"), email, role, status, owner, createdAt],
    );
  }

  async function role(orgUserId: string, roleKey: string, on?: [string, string]): Promise<void> {
    await pool.query(
      `insert into role_assignments (org_id, id, org_user_id, role_key, content_id, content_type, assigned_by)
       values ($1, $2, $3, $4, $5, $6, 'system')`,
      [org, genId("roleAssignment"), orgUserId, roleKey, on?.[0] ?? null, on?.[1] ?? null],
    );
  }

  async function course(
    id: string,
    title: string,
    lessons: number,
    unpublished = 0,
  ): Promise<string[]> {
    const moduleId = genId("module");
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'course')", [
      org,
      id,
    ]);
    await pool.query("insert into courses (org_id, id, title, slug) values ($1, $2, $3, $2)", [
      org,
      id,
      title,
    ]);
    await pool.query(
      "insert into modules (org_id, id, course_id, title, seq) values ($1, $2, $3, 'Week 1', 1)",
      [org, moduleId, id],
    );
    const activities: string[] = [];
    for (let seq = 1; seq <= lessons + unpublished; seq++) {
      const activity = genId("activity");
      await pool.query(
        "insert into activities (org_id, id, module_id, course_id, seq, settings) values ($1, $2, $3, $4, $5, $6)",
        [org, activity, moduleId, id, seq, JSON.stringify({ published: seq <= lessons })],
      );
      activities.push(activity);
    }
    return activities;
  }

  async function community(id: string, title: string, status: string): Promise<void> {
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'community')", [
      org,
      id,
    ]);
    await pool.query(
      "insert into communities (org_id, id, title, slug, status) values ($1, $2, $3, $2, $4)",
      [org, id, title, status],
    );
  }

  async function grant(
    orgUserId: string,
    target: { contentId?: string; bundleId?: string },
    status: "active" | "revoked" = "active",
  ): Promise<void> {
    await pool.query(
      `insert into entitlements (org_id, id, org_user_id, content_id, bundle_id, status, source, revoked_at)
       values ($1, $2, $3, $4, $5, $6, 'manual', case when $6 = 'revoked' then now() end)`,
      [
        org,
        genId("entitlement"),
        orgUserId,
        target.contentId ?? null,
        target.bundleId ?? null,
        status,
      ],
    );
  }

  async function progress(orgUserId: string, activityId: string, at: string): Promise<void> {
    await pool.query(
      `insert into progress_records (org_id, id, org_user_id, target_type, target_id, completed_at, updated_at)
       values ($1, $2, $3, 'activity', $4, $5, $5)`,
      [org, genId("progress"), orgUserId, activityId, at],
    );
  }

  async function list(query: Partial<PeopleQuery> = {}) {
    return queries.listPeople({ page: 1, pageSize: 20, ...query }, scope);
  }

  const shown = (rows: PersonListItem[]) => rows.map((row) => row.firstName ?? row.email);

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    queries = new DrizzleOrganizationsQueries(drizzle(pool), {
      roles: orgRoleSet(),
      fileUrls,
      categoryLists,
    });
    owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    for (const [id, name] of [
      [org, "Spanish in 90 Days"],
      [elsewhere, "Glass School"],
    ] as const) {
      await pool.query(
        "insert into organizations (id, name, slug, created_by) values ($1, $2, $1, $3)",
        [id, name, owner],
      );
    }

    const sarah = await person(org, people.sarah, "sarah", ["Sarah", "Lee"]);
    await person(org, people.james, "james", ["James", "Park"], "active", "2026-01-02T09:00:00Z");
    await person(org, people.emma, "emma", ["Emma", "Stone"], "active", "2026-01-03T09:00:00Z");
    await person(
      org,
      people.oliver,
      "oliver",
      ["Oliver", "Reed"],
      "active",
      "2026-01-04T09:00:00Z",
    );
    await person(org, people.liam, "liam", ["Liam", "Cole"], "active", "2026-01-05T09:00:00Z");
    const isla = await person(org, people.isla, "isla", ["Isla", "Moore"], "invited");
    await person(org, people.noah, "noah", ["Noah", "Hill"], "invited");
    await person(org, people.ruby, "ruby", ["Ruby", "Fox"], "invited");
    await person(elsewhere, outsider, "zoe", ["Zoe", "Lee"]);
    await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
      elsewhere,
      genId("orgUser"),
      isla,
    ]);
    await pool.query(
      "insert into user_profiles (user_id, display_name) values ($1, 'Isla the Potter')",
      [isla],
    );
    await pool.query(
      `insert into assets (org_id, id, key, kind, filename, content_type, status, uploaded_by)
       values ($1, $2, $2, 'image', 'me.png', 'image/png', 'ready', $3)`,
      [org, photo, people.sarah],
    );
    await pool.query(
      "insert into user_profiles (user_id, display_name, image_asset_org_id, image_asset_id) values ($1, 'Profe Sarah', $2, $3)",
      [sarah, org, photo],
    );

    await invite(emailOf("isla").toUpperCase(), "member", "pending", "2026-03-02T09:00:00Z");
    await invite(emailOf("noah"), "instructor", "pending", "2026-03-03T09:00:00Z");
    await invite(emailOf("ruby"), "admin", "canceled");
    await invite(emailOf("emma"), "admin", "pending", "2026-03-04T09:00:00Z");

    await pool.query(
      "insert into org_roles (org_id, id, key, name, base) values ($1, $2, 'instructor', 'Tutor', 'instructor')",
      [org, genId("orgRole")],
    );
    await pool.query(
      "insert into org_roles (org_id, id, key, name, base, levels) values ($1, $2, $3, 'Coach', 'instructor', '{course}')",
      [org, genId("orgRole"), coach],
    );
    await pool.query(
      "insert into org_roles (org_id, id, key, name, base) values ($1, $2, 'instructor', 'Glassblower', 'instructor')",
      [elsewhere, genId("orgRole")],
    );

    const [b1, b2, b3, b4, draft] = await course(items.basics, "Spanish Basics", 4, 1);
    const [g1] = await course(items.grammar, "Spanish Grammar", 2);
    await course(items.soon, "Coming soon", 0);
    const [o1] = await course(items.old, "Old course", 1);
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'course')", [
      elsewhere,
      items.basics,
    ]);
    await pool.query(
      "insert into courses (org_id, id, title, slug) values ($1, $2, 'Glass Blowing', $2)",
      [elsewhere, items.basics],
    );
    await community(items.cohort, "Spring cohort", "published");
    await community(items.draft, "Autumn cohort", "draft");
    const bundle = genId("bundle");
    await pool.query("insert into bundles (org_id, id, name) values ($1, $2, 'Starter pack')", [
      org,
      bundle,
    ]);
    await pool.query(
      "insert into bundle_items (org_id, bundle_id, content_id) values ($1, $2, $3)",
      [org, bundle, items.cohort],
    );

    await role(people.sarah, "owner");
    await role(people.emma, "moderator");
    await role(people.james, "instructor", [items.basics, "course"]);
    await role(people.james, coach, [items.grammar, "course"]);
    await role(people.emma, "moderator", [items.cohort, "community"]);
    await role(people.oliver, "moderator", [items.cohort, "community"]);
    await role(people.liam, "moderator", [items.cohort, "community"]);
    await role(people.liam, "moderator", [items.draft, "community"]);

    await grant(people.james, { contentId: items.basics });
    await grant(people.james, { contentId: items.grammar });
    await grant(people.james, { contentId: items.cohort }, "revoked");
    await grant(people.oliver, { contentId: items.basics });
    await grant(people.oliver, { bundleId: bundle });
    await grant(people.oliver, { contentId: items.soon });
    await grant(people.oliver, { contentId: items.old }, "revoked");
    await grant(people.liam, { contentId: items.draft });
    await grant(people.ruby, { contentId: items.basics });

    await progress(people.james, b1!, "2026-05-01T09:00:00Z");
    await progress(people.james, b2!, "2026-05-02T09:00:00Z");
    await progress(people.james, b3!, "2026-05-03T09:00:00Z");
    await progress(people.james, g1!, "2026-05-04T09:00:00Z");
    await progress(people.james, draft!, "2026-04-30T09:00:00Z");
    await progress(people.oliver, b4!, "2026-04-01T09:00:00Z");
    await progress(people.oliver, o1!, "2026-03-01T09:00:00Z");
  });

  afterAll(async () => {
    await pool?.end();
  });

  describe("listPeople", () => {
    it("lists every person of the organization in one shape, named first and invited after", async () => {
      const page = await list();

      expect(page.total).toBe(8);
      expect(shown(page.rows)).toEqual([
        "Emma",
        "James",
        "Liam",
        "Oliver",
        "Sarah",
        emailOf("isla").toUpperCase(),
        emailOf("noah"),
        emailOf("ruby"),
      ]);
      expect(page.rows.find((row) => row.id === people.james)).toEqual({
        id: people.james,
        firstName: "James",
        lastName: "Park",
        email: emailOf("james"),
        image: null,
        status: "active",
        joinedAt: new Date("2026-01-02T09:00:00Z"),
        invitedAt: null,
        orgRole: { key: "member", name: "Member" },
        isOwner: false,
        items: [
          {
            contentId: items.basics,
            contentType: "course",
            title: "Spanish Basics",
            roleKey: "instructor",
            roleName: "Tutor",
          },
          {
            contentId: items.grammar,
            contentType: "course",
            title: "Spanish Grammar",
            roleKey: coach,
            roleName: "Coach",
          },
        ],
        entitlementCount: 3,
        avgProgress: 63,
        lastActiveAt: new Date("2026-05-04T09:00:00Z"),
      });
    });

    it("names the owner from who holds the owner role and shows the photo they set", async () => {
      const page = await list({ search: "sarah" });

      expect(page.rows).toHaveLength(1);
      expect(page.rows[0]).toMatchObject({
        id: people.sarah,
        orgRole: { key: "owner", name: "Owner" },
        isOwner: true,
        image: fileUrls.publicImage(org, people.sarah, photo),
        entitlementCount: 0,
        avgProgress: 0,
        lastActiveAt: null,
      });
    });

    it("shows of an invited person only the email and role on the organization's own invite", async () => {
      const page = await list({ status: ["invited"] });

      expect(page.rows).toEqual([
        expect.objectContaining({
          id: people.isla,
          firstName: null,
          lastName: null,
          email: emailOf("isla").toUpperCase(),
          image: null,
          status: "invited",
          joinedAt: null,
          invitedAt: new Date("2026-03-02T09:00:00Z"),
          orgRole: { key: "member", name: "Member" },
        }),
        expect.objectContaining({
          id: people.noah,
          email: emailOf("noah"),
          invitedAt: new Date("2026-03-03T09:00:00Z"),
          orgRole: { key: "instructor", name: "Tutor" },
        }),
        expect.objectContaining({
          id: people.ruby,
          firstName: null,
          email: emailOf("ruby"),
          invitedAt: null,
          orgRole: { key: "member", name: "Member" },
          entitlementCount: 1,
        }),
      ]);
    });

    it("gives the time a person became active as joinedAt, not the time they were added", async () => {
      const page = await list({ search: emailOf("james") });

      expect(page.rows[0]?.joinedAt).toEqual(new Date("2026-01-02T09:00:00Z"));
      expect(page.rows[0]?.joinedAt).not.toEqual(new Date(invitedBefore));
    });

    it("keeps an active person's org role while an invite to change it is pending", async () => {
      const page = await list({ search: emailOf("emma") });

      expect(page.rows[0]).toMatchObject({
        id: people.emma,
        orgRole: { key: "moderator", name: "Moderator" },
        invitedAt: new Date("2026-03-04T09:00:00Z"),
      });
    });

    it("filters by status and by org role, Member and invited roles included", async () => {
      expect(shown((await list({ status: ["active"] })).rows)).toEqual([
        "Emma",
        "James",
        "Liam",
        "Oliver",
        "Sarah",
      ]);
      expect((await list({ status: ["active", "invited"] })).total).toBe(8);
      expect(shown((await list({ orgRole: ["member"] })).rows)).toEqual([
        "James",
        "Liam",
        "Oliver",
        emailOf("isla").toUpperCase(),
        emailOf("ruby"),
      ]);
      expect(shown((await list({ orgRole: ["instructor", "owner"] })).rows)).toEqual([
        "Sarah",
        emailOf("noah"),
      ]);
      expect((await list({ orgRole: ["member"], status: ["invited"] })).total).toBe(2);
    });

    it("splits the team from everyone else", async () => {
      expect(shown((await list({ team: true })).rows)).toEqual([
        "Emma",
        "James",
        "Liam",
        "Oliver",
        "Sarah",
        emailOf("noah"),
      ]);
      expect(shown((await list({ team: false })).rows)).toEqual([
        emailOf("isla").toUpperCase(),
        emailOf("ruby"),
      ]);
    });

    it("counts as team only roles whose team flag is set, on the org and on items", async () => {
      const own = genId("organization");
      const ownScope: QueryScope = { orgId: own, viewerId: "ou_viewer" };
      await pool.query(
        "insert into organizations (id, name, slug, created_by) values ($1, 'Pottery Club', $1, $2)",
        [own, owner],
      );
      const circle = genId("community");
      await pool.query(
        "insert into content_items (org_id, id, type) values ($1, $2, 'community')",
        [own, circle],
      );
      await pool.query(
        "insert into org_roles (org_id, id, key, name, base, team) values ($1, $2, 'role_mentor', 'Mentor', 'moderator', false), ($1, $3, 'moderator', 'Host', 'moderator', false)",
        [own, genId("orgRole"), genId("orgRole")],
      );
      const named = {
        emma: genId("orgUser"),
        james: genId("orgUser"),
        sarah: genId("orgUser"),
        oliver: genId("orgUser"),
      };
      for (const [key, id] of Object.entries(named)) {
        await person(own, id, `${key}.team`, [key, "Team"]);
      }
      const assign = (orgUserId: string, roleKey: string, contentId: string | null) =>
        pool.query(
          `insert into role_assignments (org_id, id, org_user_id, role_key, content_id, content_type, assigned_by)
           values ($1, $2, $3, $4, $5, $6, 'system')`,
          [
            own,
            genId("roleAssignment"),
            orgUserId,
            roleKey,
            contentId,
            contentId ? "community" : null,
          ],
        );
      await assign(named.emma, "role_mentor", circle);
      await assign(named.james, "moderator", null);
      await assign(named.sarah, "instructor", null);
      const teamOf = async (team: boolean) =>
        (await queries.listPeople({ page: 1, pageSize: 20, team }, ownScope)).rows
          .map((row) => row.firstName)
          .sort();
      expect(await teamOf(true)).toEqual(["sarah"]);
      expect(await teamOf(false)).toEqual(["emma", "james", "oliver"]);
    });

    it("shows the account that created the organization by the platform account details stored for it", async () => {
      const own = genId("organization");
      const ownScope: QueryScope = { orgId: own, viewerId: "ou_viewer" };
      const platform = genId("orgUser");
      const james = genId("orgUser");
      const platformUser = genId("user");
      await pool.query(
        "insert into users (id, external_id, email, first_name) values ($1, $2, $3, 'Platform')",
        [platformUser, `ba_${platformUser}`, emailOf("platform")],
      );
      await pool.query(
        "insert into organizations (id, name, slug, created_by) values ($1, 'Yoga', $1, $2)",
        [own, platformUser],
      );
      await pool.query(
        "insert into org_users (org_id, id, user_id, status) values ($1, $2, $3, 'active')",
        [own, platform, platformUser],
      );
      await person(own, james, "james.yoga", ["James", "Park"]);
      await pool.query(
        "insert into settings (org_id, namespace, scope_id, value) values ($1, $2, $1, $3)",
        [
          own,
          ORGANIZATION_SETTINGS_NAMESPACE,
          JSON.stringify({
            platformAccount: { firstName: "Sarah", lastName: "Lee", email: emailOf("studio") },
          }),
        ],
      );

      const rows = (await queries.listPeople({ page: 1, pageSize: 20 }, ownScope)).rows;
      expect(rows.map((row) => [row.firstName, row.lastName, row.email])).toEqual([
        ["James", "Park", emailOf("james.yoga")],
        ["Sarah", "Lee", emailOf("studio")],
      ]);
      expect(
        (
          await queries.listPeople({ page: 1, pageSize: 20, search: "sarah lee" }, ownScope)
        ).rows.map((row) => row.id),
      ).toEqual([platform]);
      const badge = await drizzle(pool).execute<{ first_name: string; display_name: string }>(
        sql`select * from ${personBadge(orgRoleSet().defaults, sql`${own}`, sql`${platform}`, sql`null`)} b`,
      );
      expect(badge.rows[0]).toMatchObject({ first_name: "Sarah", display_name: "Sarah Lee" });

      const plain = (await list()).rows.find((row) => row.id === people.sarah);
      expect(plain).toMatchObject({ firstName: "Sarah", lastName: "Lee", email: emailOf("sarah") });
    });

    it("shows a platform account with no last name by its first name alone, and an org without details by the account's own name", async () => {
      const own = genId("organization");
      const ownScope: QueryScope = { orgId: own, viewerId: "ou_viewer" };
      const platform = genId("orgUser");
      const platformUser = genId("user");
      await pool.query(
        "insert into users (id, external_id, email, first_name, last_name) values ($1, $2, $3, 'Platform', 'Account')",
        [platformUser, `ba_${platformUser}`, emailOf("platform.single")],
      );
      await pool.query(
        "insert into organizations (id, name, slug, created_by) values ($1, 'Yoga', $1, $2)",
        [own, platformUser],
      );
      await pool.query(
        "insert into org_users (org_id, id, user_id, status) values ($1, $2, $3, 'active')",
        [own, platform, platformUser],
      );
      const badge = () =>
        drizzle(pool).execute<{
          first_name: string;
          last_name: string | null;
          display_name: string;
        }>(
          sql`select * from ${personBadge(orgRoleSet().defaults, sql`${own}`, sql`${platform}`, sql`null`)} b`,
        );

      const before = (await queries.listPeople({ page: 1, pageSize: 20 }, ownScope)).rows[0];
      expect(before).toMatchObject({ firstName: "Platform", lastName: "Account" });
      expect((await badge()).rows[0]).toMatchObject({ display_name: "Platform Account" });

      await pool.query(
        "insert into settings (org_id, namespace, scope_id, value) values ($1, $2, $1, $3)",
        [
          own,
          ORGANIZATION_SETTINGS_NAMESPACE,
          JSON.stringify({
            platformAccount: {
              firstName: "Sarahs Yoga",
              lastName: null,
              email: emailOf("studio.single"),
            },
          }),
        ],
      );

      const rows = (await queries.listPeople({ page: 1, pageSize: 20 }, ownScope)).rows;
      expect(rows.map((row) => [row.firstName, row.lastName, row.email])).toEqual([
        ["Sarahs Yoga", null, emailOf("studio.single")],
      ]);
      expect(
        (
          await queries.listPeople({ page: 1, pageSize: 20, search: "sarahs yoga" }, ownScope)
        ).rows.map((row) => row.id),
      ).toEqual([platform]);
      expect((await badge()).rows[0]).toMatchObject({
        first_name: "Sarahs Yoga",
        last_name: null,
        display_name: "Sarahs Yoga",
      });
    });

    it("shows an invited person by the name on their invite only, and an active person by their own name", async () => {
      const own = genId("organization");
      const ownScope: QueryScope = { orgId: own, viewerId: "ou_viewer" };
      const grace = genId("orgUser");
      const noah = genId("orgUser");
      const ella = genId("orgUser");
      await pool.query(
        "insert into organizations (id, name, slug, created_by) values ($1, 'Pottery', $1, $2)",
        [own, owner],
      );
      const graceUser = await person(own, grace, "grace.pottery", ["Grace", "Hall"], "invited");
      await pool.query("insert into user_profiles (user_id, display_name) values ($1, 'Gee')", [
        graceUser,
      ]);
      await person(own, noah, "noah.pottery", ["Noah", "Hill"], "invited");
      await person(own, ella, "ella.pottery", ["Ella", "Stone"]);
      const invited = async (
        email: string,
        names: [string | null, string | null],
        status: "pending" | "accepted",
      ) =>
        pool.query(
          "insert into invites (org_id, id, email, first_name, last_name, role, status, invited_by) values ($1, $2, $3, $4, $5, 'member', $6, $7)",
          [own, genId("invite"), email, names[0], names[1], status, owner],
        );
      await invited(emailOf("grace.pottery"), ["Gracie", "Lane"], "pending");
      await invited(emailOf("noah.pottery"), [null, null], "pending");
      await invited(emailOf("ella.pottery"), ["Ellie", "Brook"], "accepted");
      const badge = async (orgUserId: string) =>
        (
          await drizzle(pool).execute<{
            first_name: string | null;
            last_name: string | null;
            display_name: string | null;
          }>(
            sql`select * from ${personBadge(orgRoleSet().defaults, sql`${own}`, sql`${orgUserId}`, sql`null`)} b`,
          )
        ).rows[0];
      const search = async (text: string) =>
        (await queries.listPeople({ page: 1, pageSize: 20, search: text }, ownScope)).rows.map(
          (row) => row.id,
        );

      const rows = (await queries.listPeople({ page: 1, pageSize: 20 }, ownScope)).rows;
      expect(rows.map((row) => [row.id, row.firstName, row.lastName])).toEqual([
        [ella, "Ella", "Stone"],
        [grace, "Gracie", "Lane"],
        [noah, null, null],
      ]);
      expect(await badge(grace)).toMatchObject({
        first_name: "Gracie",
        last_name: "Lane",
        display_name: "Gracie Lane",
      });
      expect(await badge(noah)).toMatchObject({
        first_name: null,
        last_name: null,
        display_name: null,
      });
      expect(await badge(ella)).toMatchObject({ first_name: "Ella", display_name: "Ella Stone" });
      expect(await search("gracie lane")).toEqual([grace]);
      expect(await search("hall")).toEqual([]);
      expect(await search("gee")).toEqual([]);
      expect(await search("hill")).toEqual([]);
      expect(await search("brook")).toEqual([]);
    });

    it("leaves out people an active grant opens the item to, directly or through a bundle", async () => {
      expect(shown((await list({ withoutAccessTo: items.basics })).rows)).toEqual([
        "Emma",
        "Liam",
        "Sarah",
        emailOf("isla").toUpperCase(),
        emailOf("noah"),
      ]);
      expect(
        shown((await list({ withoutAccessTo: items.cohort, status: ["active"] })).rows),
      ).toEqual(["Emma", "James", "Liam", "Sarah"]);
    });

    it("searches names and emails, and an invited person only by their invite's email", async () => {
      expect(shown((await list({ search: "SARA" })).rows)).toEqual(["Sarah"]);
      expect(shown((await list({ search: "park" })).rows)).toEqual(["James"]);
      expect(shown((await list({ search: " oliver reed " })).rows)).toEqual(["Oliver"]);
      expect(shown((await list({ search: "profe" })).rows)).toEqual(["Sarah"]);
      expect(shown((await list({ search: "Moore" })).rows)).toEqual([]);
      expect(shown((await list({ search: "potter" })).rows)).toEqual([]);
      expect(shown((await list({ search: `ISLA.${run}` })).rows)).toEqual([
        emailOf("isla").toUpperCase(),
      ]);
      expect(shown((await list({ search: "100%" })).rows)).toEqual([]);
    });

    it("keeps with email only the person whose email is that address, ignoring case", async () => {
      expect(shown((await list({ email: emailOf("james").toUpperCase() })).rows)).toEqual([
        "James",
      ]);
      expect(shown((await list({ email: emailOf("isla") })).rows)).toEqual([
        emailOf("isla").toUpperCase(),
      ]);
      expect(shown((await list({ email: emailOf("jame") })).rows)).toEqual([]);
      expect(shown((await list({ email: `x${emailOf("james")}` })).rows)).toEqual([]);
      expect(shown((await list({ email: emailOf("james"), status: ["invited"] })).rows)).toEqual(
        [],
      );
    });

    it("sorts by every key in both directions", async () => {
      const invited = [emailOf("isla").toUpperCase(), emailOf("noah"), emailOf("ruby")];
      const sorted = async (sort: PeopleSort) => shown((await list({ sort })).rows);

      expect(await sorted("-name")).toEqual([
        "Sarah",
        "Oliver",
        "Liam",
        "James",
        "Emma",
        ...[...invited].reverse(),
      ]);
      expect(await sorted("lastName")).toEqual([
        "Liam",
        "Sarah",
        "James",
        "Oliver",
        "Emma",
        ...invited,
      ]);
      expect(await sorted("-email")).toEqual([
        "Sarah",
        "Oliver",
        "Liam",
        "James",
        "Emma",
        ...[...invited].reverse(),
      ]);
      expect(await sorted("role")).toEqual([
        "James",
        "Liam",
        "Oliver",
        invited[0],
        invited[2],
        "Emma",
        "Sarah",
        invited[1],
      ]);
      expect(await sorted("-status")).toEqual([
        ...invited,
        "Emma",
        "James",
        "Liam",
        "Oliver",
        "Sarah",
      ]);
      expect(await sorted("-joinedAt")).toEqual([
        "Liam",
        "Oliver",
        "Emma",
        "James",
        "Sarah",
        invited[1],
        invited[0],
        invited[2],
      ]);
      expect(await sorted("joinedAt")).toEqual([
        "Sarah",
        "James",
        "Emma",
        "Oliver",
        "Liam",
        invited[0],
        invited[1],
        invited[2],
      ]);
      expect((await sorted("invitedAt")).slice(0, 3)).toEqual([invited[0], invited[1], "Emma"]);
      expect((await sorted("-invitedAt")).slice(0, 3)).toEqual(["Emma", invited[1], invited[0]]);
      expect((await sorted("-entitlementCount")).slice(0, 2)).toEqual(["Oliver", "James"]);
      expect((await sorted("entitlementCount")).slice(-2)).toEqual(["James", "Oliver"]);
      expect((await sorted("-avgProgress")).slice(0, 2)).toEqual(["James", "Oliver"]);
      expect((await sorted("-lastActiveAt")).slice(0, 2)).toEqual(["James", "Oliver"]);
      expect((await sorted("lastActiveAt")).slice(0, 2)).toEqual(["Oliver", "James"]);
    });

    it("shows on each row the figures it sorts by", async () => {
      const page = await list({ sort: "-avgProgress", orgRole: ["member"], status: ["active"] });

      expect(
        page.rows.map((row) => [row.firstName, row.entitlementCount, row.avgProgress]),
      ).toEqual([
        ["James", 3, 63],
        ["Oliver", 4, 13],
        ["Liam", 1, 0],
      ]);
      expect(page.rows[1]!.lastActiveAt).toEqual(new Date("2026-04-01T09:00:00Z"));
    });

    it("shows the average progress the person's own progress shows", async () => {
      const progress = new DrizzleProgressQueries(drizzle(pool));

      for (const id of [people.james, people.oliver, people.liam, people.sarah]) {
        const [person, own] = await Promise.all([
          queries.getPerson(id, scope),
          progress.getPersonProgress(id, scope),
        ]);
        expect(person.avgProgress).toBe(own.avgProgress);
      }
    });

    it("pages the same rows in the same order one at a time as all at once, whatever the sort", async () => {
      for (const sort of ["name", "-role", "-avgProgress", "lastActiveAt", "-joinedAt"] as const) {
        const all = await list({ sort });
        const paged: PersonListItem[] = [];
        for (let page = 1; page <= 4; page++) {
          const part = await list({ sort, page, pageSize: 3 });
          expect(part).toMatchObject({ total: 8, page, pageSize: 3 });
          paged.push(...part.rows);
        }
        expect(paged).toEqual(all.rows);
      }
    });

    it("answers the total with no rows for a page past the end", async () => {
      expect(await list({ page: 5, pageSize: 10, team: true })).toEqual({
        rows: [],
        total: 6,
        page: 5,
        pageSize: 10,
      });
      expect(await list({ search: "nobody at all" })).toEqual({
        rows: [],
        total: 0,
        page: 1,
        pageSize: 20,
      });
    });

    it("reads one organization only", async () => {
      const here = await list();
      const there = await queries.listPeople(
        { page: 1, pageSize: 20 },
        { orgId: elsewhere, viewerId: "ou_viewer" },
      );

      expect(here.rows.map((row) => row.id)).not.toContain(outsider);
      expect(shown(there.rows)).toEqual(["Isla", "Zoe"]);
      expect(there.rows[0]).toMatchObject({
        lastName: "Moore",
        email: emailOf("isla"),
        orgRole: { key: "member", name: "Member" },
        items: [],
        image: null,
      });
    });
  });

  describe("getPerson", () => {
    it("returns the person as the list shows them", async () => {
      const page = await list();

      for (const id of [people.james, people.sarah, people.isla]) {
        expect(await queries.getPerson(id, scope)).toEqual(page.rows.find((row) => row.id === id));
      }
    });

    it("does not find an unknown person or a person of another organization", async () => {
      await expect(queries.getPerson("ou_missing", scope)).rejects.toBeInstanceOf(NotFoundError);
      await expect(queries.getPerson(outsider, scope)).rejects.toBeInstanceOf(NotFoundError);
    });
  });

  describe("what the queries return", () => {
    it("parses against the schema of each resource, with no field beyond it", async () => {
      const people = await list();
      const holders = await queries.listRoleHolders(items.cohort, { page: 1, pageSize: 20 }, scope);
      const roles = await queries.listRoles({}, everyRole);

      expect(people.rows).toHaveLength(8);
      for (const row of people.rows) {
        expect(personListItemSchema.parse(row)).toEqual(row);
        const person = await queries.getPerson(row.id, scope);
        expect(personDetailSchema.parse(person)).toEqual(person);
      }
      expect(holders.rows).toHaveLength(3);
      for (const row of holders.rows) {
        expect(roleHolderListItemSchema.parse(row)).toEqual(row);
      }
      expect(roles).toHaveLength(6);
      for (const role of roles) {
        expect(roleDetailSchema.parse(role)).toEqual(role);
        const one = await queries.getRole(role.key, scope);
        expect(roleDetailSchema.parse(one)).toEqual(one);
      }
    });
  });

  describe("listRoleHolders", () => {
    it("lists the holders on an item with who they are and the name of their role", async () => {
      const page = await queries.listRoleHolders(items.grammar, { page: 1, pageSize: 20 }, scope);

      expect(page).toEqual({
        rows: [
          {
            orgUserId: people.james,
            roleKey: coach,
            roleName: "Coach",
            contentId: items.grammar,
            contentType: "course",
            firstName: "James",
            lastName: "Park",
            email: emailOf("james"),
            image: null,
            communityMember: null,
          },
        ],
        total: 1,
        page: 1,
        pageSize: 20,
      });
    });

    it("says on a community whether each holder can open it", async () => {
      const page = await queries.listRoleHolders(items.cohort, { page: 1, pageSize: 20 }, scope);

      expect(page.rows.map((row) => [row.firstName, row.communityMember])).toEqual([
        ["Emma", false],
        ["Oliver", true],
        ["Liam", false],
      ]);
      const draft = await queries.listRoleHolders(items.draft, { page: 1, pageSize: 20 }, scope);
      expect(draft.rows.map((row) => [row.firstName, row.communityMember])).toEqual([
        ["Liam", false],
      ]);
    });

    it("counts a holder whose role lets them read the community as able to open it", async () => {
      await pool.query(
        `insert into org_roles (org_id, id, key, name, base, permissions)
         values ($1, $2, 'moderator', 'Host', 'moderator', '{"communities:read": true}')`,
        [org, genId("orgRole")],
      );
      try {
        const page = await queries.listRoleHolders(items.cohort, { page: 1, pageSize: 20 }, scope);

        expect(page.rows.map((row) => [row.firstName, row.roleName, row.communityMember])).toEqual([
          ["Emma", "Host", true],
          ["Oliver", "Host", true],
          ["Liam", "Host", true],
        ]);
      } finally {
        await pool.query("delete from org_roles where org_id = $1 and key = 'moderator'", [org]);
      }
    });

    it("pages, and reads one organization only", async () => {
      const second = await queries.listRoleHolders(items.cohort, { page: 2, pageSize: 2 }, scope);

      expect(second).toMatchObject({ total: 3, page: 2, pageSize: 2 });
      expect(second.rows.map((row) => row.firstName)).toEqual(["Liam"]);
      await expect(
        queries.listRoleHolders(
          items.cohort,
          { page: 1, pageSize: 20 },
          { orgId: elsewhere, viewerId: "ou_viewer" },
        ),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it("answers not found for an item the organization does not have, and an empty page for one nobody holds a role on", async () => {
      await expect(
        queries.listRoleHolders(genId("course"), { page: 1, pageSize: 20 }, scope),
      ).rejects.toBeInstanceOf(NotFoundError);
      expect(await queries.listRoleHolders(items.old, { page: 1, pageSize: 20 }, scope)).toEqual({
        rows: [],
        total: 0,
        page: 1,
        pageSize: 20,
      });
    });
  });

  describe("listRoles and getRole", () => {
    it("lists the deployment's roles in order, then the roles the organization added", async () => {
      const roles = await queries.listRoles({}, everyRole);

      expect(roles.map((role) => [role.key, role.name, role.holders])).toEqual([
        ["owner", "Owner", 1],
        ["admin", "Admin", 1],
        ["instructor", "Tutor", 2],
        ["moderator", "Moderator", 3],
        ["member", "Member", 5],
        [coach, "Coach", 1],
      ]);
      expect(roles.find((role) => role.key === coach)).toMatchObject({
        base: "instructor",
        levels: ["course"],
        added: true,
        customized: true,
        system: false,
        givable: true,
        permissions: ["courses:read", "courses:write", "courses:moderate", "progress:read"],
      });
      expect(roles.find((role) => role.key === "owner")).toMatchObject({
        system: true,
        customized: false,
        givable: false,
      });
    });

    it("counts a person once however many items they hold the role on", async () => {
      expect((await queries.getRole("moderator", scope)).holders).toBe(3);
    });

    it("counts an active person on the role of their pending invite as well as their own", async () => {
      expect((await queries.getRole("admin", scope)).holders).toBe(1);
      expect((await queries.getRole("member", scope)).holders).toBe(5);
    });

    it("reads one role as the list shows it", async () => {
      const roles = await queries.listRoles({}, everyRole);

      for (const role of roles) {
        expect(await queries.getRole(role.key, scope)).toEqual(role);
      }
    });

    it("does not find an unknown role, and reads one organization only", async () => {
      await expect(queries.getRole("role_missing", scope)).rejects.toBeInstanceOf(NotFoundError);

      const there = { orgId: elsewhere, viewerId: "ou_viewer" };
      await expect(queries.getRole(coach, there)).rejects.toBeInstanceOf(NotFoundError);
      expect(
        (await queries.listRoles({}, { ...there, grantable: null })).map((role) => [
          role.key,
          role.name,
          role.holders,
        ]),
      ).toEqual([
        ["owner", "Owner", 0],
        ["admin", "Admin", 0],
        ["instructor", "Glassblower", 0],
        ["moderator", "Moderator", 0],
        ["member", "Member", 2],
      ]);
    });

    it("keeps, with the grantable filter, the roles whose every permission the caller holds", async () => {
      const roles = await queries.listRoles({}, everyRole);
      const grantable = async (held: Permission[]) =>
        (await queries.listRoles({ grantable: true }, { ...scope, grantable: held })).map(
          (role) => role.key,
        );
      const expected = (held: Permission[]) =>
        roles
          .filter((role) => role.permissions.every((permission) => held.includes(permission)))
          .map((role) => role.key);
      const ofCoach = roles.find((role) => role.key === coach)!.permissions;
      const ofModerator = roles.find((role) => role.key === "moderator")!.permissions;

      expect(await grantable([])).toEqual(["member"]);
      expect(await grantable([...ALL_PERMISSIONS])).toEqual(roles.map((role) => role.key));
      expect(await grantable(ofCoach)).toEqual(["member", coach]);
      expect(await grantable(ofCoach.slice(1))).toEqual(["member"]);
      for (const held of [ofModerator, [...ofCoach, ...ofModerator], ALL_PERMISSIONS.slice(1)]) {
        expect(await grantable(held)).toEqual(expected(held));
      }
      expect(await grantable(ALL_PERMISSIONS.slice(1))).not.toContain("owner");
    });

    it("returns each grantable role as the unfiltered list does", async () => {
      const roles = await queries.listRoles({}, everyRole);
      const kept = await queries.listRoles(
        { grantable: true },
        { ...scope, grantable: [...ALL_PERMISSIONS] },
      );

      expect(kept).toEqual(roles);
    });
  });

  describe("getOrganization", () => {
    it("returns the organization of the scope and no other", async () => {
      const here = await queries.getOrganization(scope);
      const there = await queries.getOrganization({ orgId: elsewhere, viewerId: "ou_viewer" });

      expect(organizationDetailSchema.parse(here)).toEqual(here);
      expect(here).toMatchObject({ id: org, slug: org });
      expect(here.createdAt).toBeInstanceOf(Date);
      expect(Object.keys(here).sort()).toEqual(["createdAt", "id", "name", "slug"]);
      expect(there).toMatchObject({ id: elsewhere, slug: elsewhere });
      expect(there.name).not.toBe(here.name);
    });

    it("does not find an organization that does not exist", async () => {
      await expect(
        queries.getOrganization({ orgId: "org_missing", viewerId: "ou_viewer" }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });
  });

  describe("listApps and getOrgApp", () => {
    it("lists the apps of the scope's organization, the course app first", async () => {
      const run = genId("app").slice(-8).toLowerCase();
      const app = (orgId: string, name: string, courses: boolean, community: boolean) => ({
        orgId,
        id: genId("app"),
        name,
        slug: `${name.toLowerCase().replace(/ /g, "-")}-${run}`,
        domain: `https://${name.toLowerCase().replace(/ /g, "-")}-${run}.example.com`,
        courses,
        community,
      });
      const club = app(org, "Glaze Club", false, true);
      const learn = app(org, "Glaze Learn", true, false);
      const other = app(elsewhere, "Glass Learn", true, true);
      for (const row of [club, learn, other]) {
        await pool.query(
          "insert into apps (org_id, id, name, slug, domain, courses, community) values ($1, $2, $3, $4, $5, $6, $7)",
          [row.orgId, row.id, row.name, row.slug, row.domain, row.courses, row.community],
        );
      }

      const listed = await queries.listApps(scope);

      expect(listed.map((row) => appListItemSchema.parse(row))).toEqual(listed);
      expect(listed).toEqual([
        {
          id: learn.id,
          name: "Glaze Learn",
          slug: learn.slug,
          domain: learn.domain,
          courses: true,
          community: false,
        },
        {
          id: club.id,
          name: "Glaze Club",
          slug: club.slug,
          domain: club.domain,
          courses: false,
          community: true,
        },
      ]);
      expect(await queries.listApps({ orgId: elsewhere, viewerId: "ou_viewer" })).toEqual([
        expect.objectContaining({ id: other.id }),
      ]);

      const one = await queries.getOrgApp(learn.id, scope);
      expect(appListItemSchema.parse(one)).toEqual(one);
      expect(one).toEqual(listed[0]);
      await expect(queries.getOrgApp(other.id, scope)).rejects.toBeInstanceOf(NotFoundError);
      await expect(queries.getOrgApp(genId("app"), scope)).rejects.toBeInstanceOf(NotFoundError);
    });
  });

  describe("getOrgNotificationCategories", () => {
    it("returns the default list until one is stored, then the stored list with only configured channels", async () => {
      const there = { orgId: elsewhere, viewerId: "ou_viewer" };
      const before = await queries.getOrgNotificationCategories(scope);
      expect(notificationCategoryListInUseSchema.parse(before)).toEqual(before);
      expect(before).toEqual({ categories: DEFAULT_CATEGORIES.org, source: "default" });

      const stored = [
        {
          key: "progress",
          covers: [{ type: "course.completed", reasons: ["subject"] }],
          channels: {
            sms: { default: true, locked: false },
            email: { default: false, locked: false },
          },
        },
      ];
      await pool.query(
        "insert into settings (org_id, namespace, scope_id, value) values ($1, 'organizations', $1, $2)",
        [org, JSON.stringify({ notificationCategories: stored, other: true })],
      );

      expect(await queries.getOrgNotificationCategories(scope)).toEqual({
        categories: [
          {
            key: "progress",
            covers: [{ type: "course.completed", reasons: ["subject"] }],
            channels: { email: { default: false, locked: false } },
          },
        ],
        source: "stored",
      });
      expect(await queries.getOrgNotificationCategories(there)).toEqual({
        categories: DEFAULT_CATEGORIES.org,
        source: "default",
      });
    });
  });
});
