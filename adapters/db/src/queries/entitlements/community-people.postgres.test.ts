import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { createFileUrls, fakeAssetLinks } from "@headless-lms/core/assets";
import { orgRoleSet } from "@headless-lms/core/organizations";
import {
  communityMemberContactSchema,
  communityMemberDetailSchema,
  communityMemberListItemSchema,
  spaceMemberContactsPageSchema,
  spaceMemberDetailSchema,
  spaceMembersPageSchema,
} from "@headless-lms/core/schemas";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type { CommunityScope } from "@headless-lms/core/shared/queries";
import { genId } from "@headless-lms/core/shared/id";
import { noopLogger } from "@headless-lms/core/shared/logger";
import type { CommunityMembersQuery, SpaceMembersQuery } from "@headless-lms/core/types";
import { runMigrations } from "../../migrate.js";
import { DrizzleContentQueries } from "../content.js";
import { DrizzleEntitlementsQueries } from "../entitlements.js";
import { DrizzleReportingQueries } from "../reporting.js";
import { categoryLists } from "../testing.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("community people queries on Postgres", () => {
  let pool: pg.Pool;
  let queries: DrizzleEntitlementsQueries;
  const org = genId("organization");
  const elsewhere = genId("organization");
  const run = genId("user").slice(-8).toLowerCase();
  const emailOf = (name: string) => `${name}.${run}@example.com`;
  const people = {
    sarah: genId("orgUser"),
    james: genId("orgUser"),
    emma: genId("orgUser"),
    oliver: genId("orgUser"),
    liam: genId("orgUser"),
    isla: genId("orgUser"),
    noah: genId("orgUser"),
    ruby: genId("orgUser"),
    grace: genId("orgUser"),
    tom: genId("orgUser"),
    zoe: genId("orgUser"),
    lucy: genId("orgUser"),
  };
  const outsider = genId("orgUser");
  const cohort = genId("community");
  const draft = genId("community");
  const membership = genId("bundle");
  const spaces = { open: genId("space"), clinic: genId("space"), lounge: genId("space") };
  const placements: Record<string, string> = {};
  const photo = genId("asset");
  const fileUrls = createFileUrls((key) => `https://cdn.test/${key}`);

  const nowhere = { org: false, content: [] };
  const everywhere = { org: true, content: [] };
  const staff: CommunityScope = {
    orgId: org,
    viewerId: people.sarah,
    communities: { reads: everywhere, moderates: everywhere },
  };
  const as = (
    viewer: keyof typeof people,
    held: { reads?: boolean; moderates?: boolean } = {},
  ): CommunityScope => ({
    orgId: org,
    viewerId: people[viewer],
    communities: {
      reads: held.reads ? { org: false, content: [cohort] } : nowhere,
      moderates: held.moderates ? { org: false, content: [cohort] } : nowhere,
    },
  });
  const page = { page: 1, pageSize: 20 };
  const nameOf = (orgUserId: string) =>
    Object.entries(people).find(([, id]) => id === orgUserId)?.[0] ?? orgUserId;
  const members = async (
    query: Partial<CommunityMembersQuery> = {},
    scope: CommunityScope = staff,
    communityId = cohort,
  ) => queries.listCommunityMembers(communityId, { ...page, ...query }, scope);
  const memberNames = async (
    query: Partial<CommunityMembersQuery> = {},
    scope: CommunityScope = staff,
    communityId = cohort,
  ) => (await members(query, scope, communityId)).rows.map((row) => nameOf(row.orgUserId));
  const placed = async (
    query: Partial<SpaceMembersQuery> = {},
    scope: CommunityScope = staff,
    spaceId = spaces.clinic,
  ) => queries.listSpaceMembers(spaceId, { ...page, ...query }, scope);
  const placedNames = async (
    query: Partial<SpaceMembersQuery> = {},
    scope: CommunityScope = staff,
  ) => (await placed(query, scope)).rows.map((row) => nameOf(row.orgUserId));

  async function person(
    orgId: string,
    orgUserId: string,
    name: string,
    names: [string | null, string | null],
    status: "active" | "invited" = "active",
  ): Promise<string> {
    const userId = genId("user");
    await pool.query(
      "insert into users (id, email, first_name, last_name) values ($1, $2, $3, $4)",
      [userId, emailOf(name), names[0], names[1]],
    );
    await pool.query(
      "insert into org_users (org_id, id, user_id, status) values ($1, $2, $3, $4)",
      [orgId, orgUserId, userId, status],
    );
    return userId;
  }

  async function community(orgId: string, id: string, title: string, status: string) {
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'community')", [
      orgId,
      id,
    ]);
    await pool.query(
      "insert into communities (org_id, id, title, slug, status) values ($1, $2, $3, $2, $4)",
      [orgId, id, title, status],
    );
  }

  async function role(orgUserId: string, roleKey: string, communityId?: string): Promise<void> {
    await pool.query(
      `insert into role_assignments (org_id, id, org_user_id, role_key, content_id, content_type, assigned_by)
       values ($1, $2, $3, $4, $5, $6, 'system')`,
      [
        org,
        genId("roleAssignment"),
        orgUserId,
        roleKey,
        communityId ?? null,
        communityId ? "community" : null,
      ],
    );
  }

  async function grant(
    orgUserId: string,
    target: { contentId?: string; bundleId?: string },
    state: "active" | "expired" | "revoked" = "active",
    orgId = org,
  ): Promise<void> {
    await pool.query(
      `insert into entitlements (org_id, id, org_user_id, content_id, bundle_id, status, source, expires_at, revoked_at)
       values ($1, $2, $3, $4, $5, $6, 'manual', $7, $8)`,
      [
        orgId,
        genId("entitlement"),
        orgUserId,
        target.contentId ?? null,
        target.bundleId ?? null,
        state === "revoked" ? "revoked" : "active",
        state === "expired" ? new Date(Date.now() - 60_000) : null,
        state === "revoked" ? new Date() : null,
      ],
    );
  }

  async function space(id: string, name: string, accessRule: string, seq: number): Promise<void> {
    await pool.query(
      "insert into spaces (org_id, id, community_id, name, seq, access_rule) values ($1, $2, $3, $4, $5, $6)",
      [org, id, cohort, name, seq, accessRule],
    );
  }

  async function place(
    spaceId: string,
    who: keyof typeof people,
    status: "requested" | "invited" | "active" | "revoked",
    source: "request" | "invite" | "manual",
    createdAt: string,
    updatedAt = createdAt,
  ): Promise<void> {
    const id = genId("spaceMember");
    if (spaceId === spaces.clinic) {
      placements[who] = id;
    }
    await pool.query(
      `insert into space_members (org_id, id, community_id, space_id, org_user_id, status, source, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [org, id, cohort, spaceId, people[who], status, source, createdAt, updatedAt],
    );
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    queries = new DrizzleEntitlementsQueries(drizzle(pool), { fileUrls, roles: orgRoleSet() });
    const owner = genId("user");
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
    await person(org, people.james, "james", ["James", "Park"]);
    await person(org, people.emma, "emma", ["Emma", "Stone"]);
    await person(org, people.oliver, "oliver", ["Oliver", "Reed"]);
    await person(org, people.liam, "liam", ["Liam", "Cole"]);
    const isla = await person(org, people.isla, "isla", ["Isla", "Moore"], "invited");
    await person(org, people.noah, "noah", ["Noah", "Hill"]);
    await person(org, people.ruby, "ruby", ["Ruby", "Fox"]);
    await person(org, people.grace, "grace", ["Grace", "Hall"]);
    await person(org, people.tom, "tom", ["Tom", "Baker"]);
    const zoe = await person(org, people.zoe, "zoe", ["Zoe", "Lane"]);
    await person(org, people.lucy, "lucy", ["Lucy", "Dunn"]);
    await person(elsewhere, outsider, "piper", ["Piper", "Glass"]);
    await pool.query(
      "insert into invites (org_id, id, email, role, status, invited_by) values ($1, $2, $3, 'member', 'pending', $4)",
      [org, genId("invite"), emailOf("isla").toUpperCase(), owner],
    );
    await pool.query(
      `insert into assets (org_id, id, key, kind, filename, content_type, status, uploaded_by)
       values ($1, $2, $2, 'image', 'me.png', 'image/png', 'ready', $3)`,
      [org, photo, people.sarah],
    );
    await pool.query(
      `insert into user_profiles (user_id, display_name, headline, bio, image_asset_org_id, image_asset_id)
       values ($1, '  Profe Sarah  ', 'Founder', 'Teaches Spanish.', $2, $3)`,
      [sarah, org, photo],
    );
    await pool.query(
      "insert into user_profiles (user_id, display_name, headline, bio) values ($1, 'Isla M', 'Joining soon', 'Hidden until she joins.')",
      [isla],
    );
    await pool.query("insert into user_profiles (user_id, display_name) values ($1, 'Zed')", [zoe]);

    await community(org, cohort, "Spring cohort", "published");
    await community(org, draft, "Autumn cohort", "draft");
    await community(elsewhere, cohort, "Glass cohort", "published");
    await pool.query("insert into bundles (org_id, id, name) values ($1, $2, 'Membership')", [
      org,
      membership,
    ]);
    await pool.query(
      "insert into bundle_items (org_id, bundle_id, content_id) values ($1, $2, $3)",
      [org, membership, cohort],
    );
    await space(spaces.open, "Welcome", "all_members", 1);
    await space(spaces.clinic, "Clinic", "by_request", 2);
    await space(spaces.lounge, "Lounge", "by_invite", 3);

    await role(people.sarah, "owner");
    await role(people.oliver, "moderator", cohort);
    await role(people.liam, "moderator", cohort);
    await role(people.lucy, "instructor");

    await grant(people.james, { contentId: cohort });
    await grant(people.james, { contentId: draft });
    await grant(people.emma, { bundleId: membership });
    await grant(people.oliver, { contentId: cohort });
    await grant(people.isla, { contentId: cohort });
    await grant(people.noah, { contentId: cohort }, "expired");
    await grant(people.ruby, { contentId: cohort }, "revoked");
    await grant(people.grace, { contentId: cohort });
    await grant(people.tom, { contentId: cohort });
    await grant(people.zoe, { contentId: cohort });
    await grant(people.lucy, { contentId: cohort });
    await grant(outsider, { contentId: cohort }, "active", elsewhere);

    await place(
      spaces.clinic,
      "james",
      "active",
      "request",
      "2026-03-01T09:00:00Z",
      "2026-03-10T09:00:00Z",
    );
    await place(spaces.clinic, "emma", "requested", "request", "2026-03-02T09:00:00Z");
    await place(spaces.clinic, "oliver", "active", "manual", "2026-03-03T09:00:00Z");
    await place(spaces.clinic, "grace", "invited", "invite", "2026-03-04T09:00:00Z");
    await place(spaces.clinic, "tom", "revoked", "request", "2026-03-05T09:00:00Z");
    await place(spaces.clinic, "lucy", "active", "manual", "2026-03-06T09:00:00Z");
    await place(spaces.lounge, "grace", "invited", "invite", "2026-03-07T09:00:00Z");
    await place(spaces.lounge, "james", "active", "invite", "2026-03-08T09:00:00Z");
    await place(spaces.lounge, "noah", "active", "invite", "2026-03-09T09:00:00Z");
  });

  afterAll(async () => {
    await pool?.end();
  });

  describe("listCommunityMembers", () => {
    it("lists who holds an active grant that opens the published community or holds communities:read on it", async () => {
      const result = await members();

      expect(result.total).toBe(9);
      expect(result.rows.map((row) => nameOf(row.orgUserId))).toEqual([
        "emma",
        "grace",
        "james",
        "lucy",
        "oliver",
        "sarah",
        "tom",
        "zoe",
        "isla",
      ]);
      for (const absent of [people.liam, people.noah, people.ruby, outsider]) {
        expect(result.rows.map((row) => row.orgUserId)).not.toContain(absent);
      }
    });

    it("returns each person with their profile, badge and whether they open every space", async () => {
      const rows = new Map((await members()).rows.map((row) => [nameOf(row.orgUserId), row]));

      expect(rows.get("sarah")).toEqual({
        orgUserId: people.sarah,
        firstName: "Sarah",
        lastName: "Lee",
        displayName: "Profe Sarah",
        headline: "Founder",
        bio: "Teaches Spanish.",
        image: fileUrls.publicImage(org, people.sarah, photo),
        team: true,
        roleName: "Owner",
        opensEverySpace: true,
      });
      expect(rows.get("james")).toEqual({
        orgUserId: people.james,
        firstName: "James",
        lastName: "Park",
        displayName: "James Park",
        headline: null,
        bio: null,
        image: null,
        team: false,
        roleName: null,
        opensEverySpace: false,
      });
      expect(rows.get("oliver")).toMatchObject({
        team: true,
        roleName: "Moderator",
        opensEverySpace: true,
      });
      expect(rows.get("lucy")).toMatchObject({
        team: true,
        roleName: "Instructor",
        opensEverySpace: false,
      });
      expect(rows.get("zoe")).toMatchObject({ displayName: "Zed", team: false });
    });

    it("keeps an invited person's profile back", async () => {
      const isla = (await members()).rows.find((row) => row.orgUserId === people.isla);

      expect(isla).toEqual({
        orgUserId: people.isla,
        firstName: null,
        lastName: null,
        displayName: null,
        headline: null,
        bio: null,
        image: null,
        team: false,
        roleName: null,
        opensEverySpace: false,
      });
    });

    it("returns rows that parse against the schema, with no field beyond it", async () => {
      for (const scope of [staff, as("james")]) {
        const result = await members({}, scope);
        expect(result.rows).toHaveLength(9);
        for (const row of result.rows) {
          expect(communityMemberListItemSchema.parse(row)).toEqual(row);
        }
      }
    });

    it("opens to a member, a reader and a moderator who is a member, and to nobody else", async () => {
      expect(await memberNames({}, as("james"))).toHaveLength(9);
      expect(await memberNames({}, as("isla"))).toHaveLength(9);
      expect(await memberNames({}, as("oliver", { moderates: true }))).toHaveLength(9);
      expect(await memberNames({}, as("liam", { reads: true }))).toHaveLength(9);
      await expect(members({}, as("liam", { moderates: true }))).rejects.toBeInstanceOf(
        NotFoundError,
      );

      for (const stranger of ["liam", "noah", "ruby"] as const) {
        await expect(members({}, as(stranger))).rejects.toBeInstanceOf(NotFoundError);
      }
      const elsewhereOnly = { org: false, content: [draft] };
      await expect(
        members({}, { ...as("liam"), communities: { reads: elsewhereOnly, moderates: elsewhereOnly } }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it("does not find an unknown community or one of another organization", async () => {
      await expect(members({}, staff, "cmy_missing")).rejects.toBeInstanceOf(NotFoundError);
      await expect(
        members({}, { ...staff, orgId: elsewhere, communities: { reads: nowhere, moderates: nowhere } }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it("reads one organization only", async () => {
      const there = await members(
        {},
        { orgId: elsewhere, viewerId: outsider, communities: { reads: nowhere, moderates: nowhere } },
      );

      expect(there.rows.map((row) => [row.orgUserId, row.firstName])).toEqual([
        [outsider, "Piper"],
      ]);
    });

    it("counts a grant only while the community is published", async () => {
      expect(await memberNames({}, staff, draft)).toEqual(["sarah"]);
      await expect(members({}, as("james"), draft)).rejects.toBeInstanceOf(NotFoundError);
    });

    it("searches names, and never the email", async () => {
      expect(await memberNames({ search: "PARK" })).toEqual(["james"]);
      expect(await memberNames({ search: "james pa" })).toEqual(["james"]);
      expect(await memberNames({ search: "  profe " })).toEqual(["sarah"]);
      expect(await memberNames({ search: "lee" })).toEqual(["sarah"]);
      expect(await memberNames({ search: "moore" })).toEqual([]);
      for (const scope of [staff, as("james")]) {
        expect(await memberNames({ search: `emma.${run}` }, scope)).toEqual([]);
        expect(await memberNames({ search: "@example.com" }, scope)).toEqual([]);
      }
      expect(await memberNames({ search: "100%" })).toEqual([]);
    });

    it("filters by team", async () => {
      expect(await memberNames({ team: true })).toEqual(["lucy", "oliver", "sarah"]);
      expect(await memberNames({ team: false })).toEqual([
        "emma",
        "grace",
        "james",
        "tom",
        "zoe",
        "isla",
      ]);
    });

    it("keeps, with notInSpace, the people who can still be placed in the space", async () => {
      expect(await memberNames({ notInSpace: spaces.clinic })).toEqual(["tom", "zoe", "isla"]);
      expect(await memberNames({ notInSpace: spaces.lounge })).toEqual([
        "emma",
        "lucy",
        "tom",
        "zoe",
        "isla",
      ]);
    });

    it("leaves out the people named in excluding", async () => {
      expect(
        await memberNames({ notInSpace: spaces.clinic, excluding: [people.tom, people.liam] }),
      ).toEqual(["zoe", "isla"]);
      expect((await members({ excluding: [people.sarah] })).total).toBe(8);
    });

    it("sorts by display name, first name or last name, people without one last", async () => {
      expect(await memberNames({ sort: "-name" })).toEqual([
        "zoe",
        "tom",
        "sarah",
        "oliver",
        "lucy",
        "james",
        "grace",
        "emma",
        "isla",
      ]);
      expect(await memberNames({ sort: "firstName" })).toEqual([
        "emma",
        "grace",
        "james",
        "lucy",
        "oliver",
        "sarah",
        "tom",
        "zoe",
        "isla",
      ]);
      expect(await memberNames({ sort: "lastName" })).toEqual([
        "tom",
        "lucy",
        "grace",
        "zoe",
        "sarah",
        "james",
        "oliver",
        "emma",
        "isla",
      ]);
      expect(await memberNames({ sort: "-lastName" })).toEqual([
        "emma",
        "oliver",
        "james",
        "sarah",
        "zoe",
        "grace",
        "lucy",
        "tom",
        "isla",
      ]);
    });

    it("pages in the database and keeps the total past the last page", async () => {
      const second = await members({ page: 2, pageSize: 4 });
      const beyond = await members({ page: 4, pageSize: 4 });

      expect(second.rows.map((row) => nameOf(row.orgUserId))).toEqual([
        "oliver",
        "sarah",
        "tom",
        "zoe",
      ]);
      expect(second).toMatchObject({ total: 9, page: 2, pageSize: 4 });
      expect(beyond).toEqual({ rows: [], total: 9, page: 4, pageSize: 4 });
      expect(await members({ search: "nobody" })).toEqual({ rows: [], total: 0, ...page });
    });
  });

  describe("listCommunityMemberContacts", () => {
    const contacts = (
      query: Partial<CommunityMembersQuery> = {},
      scope: CommunityScope = staff,
      communityId = cohort,
    ) => queries.listCommunityMemberContacts(communityId, { ...page, ...query }, scope);

    it("returns the rows of the member list with the email of each person", async () => {
      const query = { sort: "-lastName", team: false } as const;
      const listed = await members(query);
      const result = await contacts(query);

      expect(result).toEqual({
        ...listed,
        rows: listed.rows.map((row) => {
          const name = nameOf(row.orgUserId);
          return { ...row, email: name === "isla" ? emailOf(name).toUpperCase() : emailOf(name) };
        }),
      });
      for (const row of result.rows) {
        expect(communityMemberContactSchema.parse(row)).toEqual(row);
      }
    });

    it("searches names and emails", async () => {
      const found = async (search: string) =>
        (await contacts({ search })).rows.map((row) => nameOf(row.orgUserId));

      expect(await found("PARK")).toEqual(["james"]);
      expect(await found(`emma.${run}`)).toEqual(["emma"]);
      expect(await found(`isla.${run}`)).toEqual(["isla"]);
    });

    it("opens to a moderator who is a member, and to nobody else", async () => {
      expect((await contacts({}, as("oliver", { moderates: true }))).total).toBe(9);
      for (const scope of [
        as("james"),
        as("liam", { reads: true }),
        as("liam", { moderates: true }),
      ]) {
        await expect(contacts({}, scope)).rejects.toBeInstanceOf(NotFoundError);
      }
      await expect(contacts({}, staff, "cmy_missing")).rejects.toBeInstanceOf(NotFoundError);
    });
  });

  describe("the member count of a community", () => {
    const content = () =>
      new DrizzleContentQueries(drizzle(pool), {
        roles: orgRoleSet(),
        fileUrls,
        links: fakeAssetLinks({ sign: async (key) => key }),
        categoryLists,
        logger: noopLogger,
      });
    const communityScope = {
      orgId: org,
      viewerId: people.sarah,
      communities: { reads: everywhere, moderates: everywhere },
    };

    it("counts the people listCommunityMembers lists, in a published and in a draft community", async () => {
      for (const id of [cohort, draft]) {
        const detail = await content().getCommunity(id, communityScope);
        expect(detail.memberCount).toBe((await members({}, staff, id)).total);
      }
      expect((await content().getCommunity(cohort, communityScope)).memberCount).toBe(9);
      expect((await content().getCommunity(draft, communityScope)).memberCount).toBe(1);
    });

    it("gives the community analytics the same count", async () => {
      const reporting = new DrizzleReportingQueries(drizzle(pool), { roles: orgRoleSet() });

      for (const id of [cohort, draft]) {
        const analytics = await reporting.getCommunityAnalytics(id, staff);
        expect(analytics.memberCount).toBe((await members({}, staff, id)).total);
      }
    });

    it("gives a space open to every member the community's count", async () => {
      const welcome = await content().getSpace(spaces.open, {
        ...communityScope,
        linked: {
          course: everywhere,
          download: everywhere,
          community: everywhere,
          event: everywhere,
        },
      });

      expect(welcome.accessRule).toBe("all_members");
      expect(welcome.memberCount).toBe((await members({}, staff, cohort)).total);
      expect(welcome.memberCount).toBe(9);
    });
  });

  describe("a holder of communities:moderate who is not a member", () => {
    const reporting = () => new DrizzleReportingQueries(drizzle(pool), { roles: orgRoleSet() });
    const item = { id: cohort, types: ["community" as const] };
    const grants = (scope: CommunityScope) =>
      queries.listEntitlements({ ...page, contentId: cohort }, { ...scope, item });
    const series = (scope: CommunityScope) =>
      queries.listEnrollmentSeries({ days: 7, contentId: cohort }, { ...scope, item });
    const grantRead = (grantId: string, scope: CommunityScope, everyGrant = false) =>
      queries.getEntitlement(grantId, {
        ...scope,
        everyGrant,
        items: { course: everywhere, event: everywhere },
      });

    it("does not find the community's analytics, which a moderator who is a member reads", async () => {
      expect((await reporting().getCommunityAnalytics(cohort, as("oliver", { moderates: true }))).memberCount).toBe(9);
      expect(
        (await reporting().getCommunityAnalytics(cohort, as("liam", { reads: true, moderates: true })))
          .memberCount,
      ).toBe(9);
      for (const scope of [as("liam", { moderates: true }), as("james"), as("liam", { reads: true })]) {
        await expect(reporting().getCommunityAnalytics(cohort, scope)).rejects.toBeInstanceOf(
          NotFoundError,
        );
      }
    });

    it("does not find the grants to the community, which a moderator who is a member lists", async () => {
      expect((await grants(as("oliver", { moderates: true }))).total).toBe(9);
      expect((await grants(as("liam", { reads: true, moderates: true }))).total).toBe(9);
      await expect(grants(as("liam", { moderates: true }))).rejects.toBeInstanceOf(NotFoundError);
      expect(
        (
          await queries.listEntitlements(
            { ...page, contentId: cohort },
            { ...as("liam", { moderates: true }), item: null },
          )
        ).total,
      ).toBe(9);
    });

    it("does not find the community's enrollment series, which a moderator who is a member reads", async () => {
      expect(await series(as("oliver", { moderates: true }))).toHaveLength(7);
      await expect(series(as("liam", { moderates: true }))).rejects.toBeInstanceOf(NotFoundError);
    });

    it("does not find a grant to the community, which a moderator who is a member reads", async () => {
      const [first] = (await grants(staff)).rows;
      const grant = first!;

      expect(await grantRead(grant.id, as("oliver", { moderates: true }))).toEqual(grant);
      expect(await grantRead(grant.id, as("liam", { moderates: true }), true)).toEqual(grant);
      await expect(grantRead(grant.id, as("liam", { moderates: true }))).rejects.toBeInstanceOf(
        NotFoundError,
      );
      await expect(grantRead(grant.id, as("liam", { reads: true }))).rejects.toBeInstanceOf(
        NotFoundError,
      );
    });
  });

  describe("a placement whose holder no longer holds the community", () => {
    it("is left out of the roster and its counts, as the space's member count leaves it out", async () => {
      const content = new DrizzleContentQueries(drizzle(pool), {
        roles: orgRoleSet(),
        fileUrls,
        links: fakeAssetLinks({ sign: async (key) => key }),
        categoryLists,
        logger: noopLogger,
      });
      const lounge = await content.getSpace(spaces.lounge, {
        orgId: org,
        viewerId: people.sarah,
        communities: { reads: everywhere, moderates: everywhere },
        linked: {
          course: everywhere,
          download: everywhere,
          community: everywhere,
          event: everywhere,
        },
      });
      const roster = await placed({}, staff, spaces.lounge);

      expect(roster.rows.map((row) => [nameOf(row.orgUserId), row.status])).toEqual([
        ["grace", "invited"],
        ["james", "active"],
      ]);
      expect(roster.counts.active).toBe(1);
      expect(lounge.memberCount).toBe(roster.counts.active);
      await expect(
        queries.getSpaceMember(spaces.lounge, people.noah, staff),
      ).rejects.toBeInstanceOf(NotFoundError);
      await expect(
        queries.getSpaceMember(spaces.lounge, people.noah, as("noah")),
      ).rejects.toBeInstanceOf(NotFoundError);
    });
  });

  describe("listSpaceMembers", () => {
    const none = { requested: 0, invited: 0, active: 0, revoked: 0 };

    it("lists every placement to a moderator, oldest first, with the counts per status", async () => {
      const result = await placed();

      expect(result.rows.map((row) => [nameOf(row.orgUserId), row.status])).toEqual([
        ["james", "active"],
        ["emma", "requested"],
        ["grace", "invited"],
        ["tom", "revoked"],
        ["lucy", "active"],
      ]);
      expect(result).toMatchObject({
        total: 5,
        page: 1,
        pageSize: 20,
        counts: { requested: 1, invited: 1, active: 2, revoked: 1 },
      });
    });

    it("returns the placement with the person joined", async () => {
      const rows = new Map((await placed()).rows.map((row) => [nameOf(row.orgUserId), row]));

      expect(rows.get("james")).toEqual({
        id: placements.james,
        orgUserId: people.james,
        firstName: "James",
        lastName: "Park",
        displayName: "James Park",
        headline: null,
        bio: null,
        image: null,
        team: false,
        roleName: null,
        status: "active",
        source: "request",
        createdAt: new Date("2026-03-01T09:00:00Z"),
        updatedAt: new Date("2026-03-10T09:00:00Z"),
      });
      expect(rows.get("lucy")).toMatchObject({
        id: placements.lucy,
        team: true,
        roleName: "Instructor",
        source: "manual",
      });
    });

    it("returns a page that parses against the schema, with no field beyond it", async () => {
      for (const scope of [staff, as("james")]) {
        const result = await placed({}, scope);
        expect(result.rows.length).toBeGreaterThan(0);
        expect(spaceMembersPageSchema.parse(result)).toEqual(result);
      }
    });

    it("leaves out a person who opens every space of the community", async () => {
      expect(await placedNames()).not.toContain("oliver");
      expect(await placedNames({ status: "active" })).toEqual(["james", "lucy"]);
    });

    it("filters by status and keeps the counts of every status", async () => {
      const active = await placed({ status: "active" });
      const revoked = await placed({ status: "revoked" });

      expect(active.rows.map((row) => nameOf(row.orgUserId))).toEqual(["james", "lucy"]);
      expect(active.total).toBe(2);
      expect(active.counts).toEqual({ requested: 1, invited: 1, active: 2, revoked: 1 });
      expect(revoked.rows.map((row) => nameOf(row.orgUserId))).toEqual(["tom"]);
      expect(revoked.total).toBe(1);
    });

    it("searches names, never the email, and counts among the matches", async () => {
      const lucy = await placed({ search: "dunn" });

      expect(lucy.rows.map((row) => nameOf(row.orgUserId))).toEqual(["lucy"]);
      expect(lucy.total).toBe(1);
      expect(lucy.counts).toEqual({ ...none, active: 1 });
      expect(await placedNames({ search: "stone" })).toEqual(["emma"]);
      for (const scope of [staff, as("james")]) {
        expect(await placed({ search: "@example.com" }, scope)).toMatchObject({
          total: 0,
          counts: none,
        });
      }
      expect(await placedNames({ search: "tom", status: "active" })).toEqual([]);
    });

    it("sorts by when the placement was made, when it changed, or the name", async () => {
      expect(await placedNames({ sort: "-createdAt" })).toEqual([
        "lucy",
        "tom",
        "grace",
        "emma",
        "james",
      ]);
      expect(await placedNames({ sort: "updatedAt" })).toEqual([
        "emma",
        "grace",
        "tom",
        "lucy",
        "james",
      ]);
      expect(await placedNames({ sort: "name" })).toEqual([
        "emma",
        "grace",
        "james",
        "lucy",
        "tom",
      ]);
      expect(await placedNames({ sort: "-name" })).toEqual([
        "tom",
        "lucy",
        "james",
        "grace",
        "emma",
      ]);
    });

    it("pages in the database and keeps the total past the last page", async () => {
      const second = await placed({ page: 2, pageSize: 2 });
      const beyond = await placed({ page: 9, pageSize: 2 });

      expect(second.rows.map((row) => nameOf(row.orgUserId))).toEqual(["grace", "tom"]);
      expect(second).toMatchObject({ total: 5, page: 2, pageSize: 2 });
      expect(beyond.rows).toEqual([]);
      expect(beyond.total).toBe(5);
      expect(beyond.counts).toEqual({ requested: 1, invited: 1, active: 2, revoked: 1 });
    });

    it("shows a person who opens the space its active members only", async () => {
      for (const scope of [as("james"), as("liam", { reads: true })]) {
        const result = await placed({}, scope);

        expect(result.rows.map((row) => [nameOf(row.orgUserId), row.status])).toEqual([
          ["james", "active"],
          ["lucy", "active"],
        ]);
        expect(result.total).toBe(2);
        expect(result.counts).toEqual({ ...none, active: 2 });
        expect((await placed({ status: "requested" }, scope)).rows).toEqual([]);
      }
    });

    it("opens to a moderator who is a member, and to none who holds no grant", async () => {
      expect(await placedNames({}, as("oliver", { moderates: true }))).toHaveLength(5);
      await expect(placed({}, as("liam", { moderates: true }))).rejects.toBeInstanceOf(
        NotFoundError,
      );
    });

    it("answers not found to a person who cannot open the space", async () => {
      for (const viewer of ["emma", "grace", "tom", "zoe", "noah", "liam"] as const) {
        await expect(placed({}, as(viewer))).rejects.toBeInstanceOf(NotFoundError);
      }
    });

    it("lists no placement in a space every member opens", async () => {
      expect(await placed({}, as("zoe"), spaces.open)).toEqual({
        rows: [],
        total: 0,
        ...page,
        counts: none,
      });
      await expect(placed({}, as("noah"), spaces.open)).rejects.toBeInstanceOf(NotFoundError);
    });

    it("does not find an unknown space or a space of another organization", async () => {
      await expect(queries.listSpaceMembers("spc_missing", page, staff)).rejects.toBeInstanceOf(
        NotFoundError,
      );
      await expect(
        queries.listSpaceMembers(spaces.clinic, page, { ...staff, orgId: elsewhere }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });
  });

  describe("listSpaceMemberContacts", () => {
    const contacts = (
      query: Partial<SpaceMembersQuery> = {},
      scope: CommunityScope = staff,
      spaceId = spaces.clinic,
    ) => queries.listSpaceMemberContacts(spaceId, { ...page, ...query }, scope);

    it("returns the placements of the member list with the email of each person", async () => {
      const listed = await placed({ sort: "name" });
      const result = await contacts({ sort: "name" });

      expect(result).toEqual({
        ...listed,
        rows: listed.rows.map((row) => ({ ...row, email: emailOf(nameOf(row.orgUserId)) })),
      });
      expect(spaceMemberContactsPageSchema.parse(result)).toEqual(result);
    });

    it("searches names and emails and counts among the matches", async () => {
      const emma = await contacts({ search: `emma.${run}` });

      expect(emma.rows.map((row) => nameOf(row.orgUserId))).toEqual(["emma"]);
      expect(emma.counts).toEqual({ requested: 1, invited: 0, active: 0, revoked: 0 });
      expect((await contacts({ search: "dunn" })).total).toBe(1);
    });

    it("opens to a moderator who is a member, and to nobody else", async () => {
      expect((await contacts({}, as("oliver", { moderates: true }))).total).toBe(5);
      for (const scope of [
        as("james"),
        as("liam", { reads: true }),
        as("liam", { moderates: true }),
      ]) {
        await expect(contacts({}, scope)).rejects.toBeInstanceOf(NotFoundError);
      }
      await expect(contacts({}, staff, "spc_missing")).rejects.toBeInstanceOf(NotFoundError);
    });
  });

  describe("getCommunityMember", () => {
    const read = (orgUserId: string, scope: CommunityScope = staff, communityId = cohort) =>
      queries.getCommunityMember(communityId, orgUserId, scope);

    it("reads one member as the list shows them", async () => {
      for (const scope of [staff, as("james")]) {
        for (const row of (await members({}, scope)).rows) {
          const one = await read(row.orgUserId, scope);
          expect(one).toEqual(row);
          expect(communityMemberDetailSchema.parse(one)).toEqual(one);
        }
      }
    });

    it("reads a team member, a plain member and an invited person", async () => {
      expect(await read(people.oliver, as("james"))).toMatchObject({
        orgUserId: people.oliver,
        team: true,
        roleName: "Moderator",
        opensEverySpace: true,
      });
      expect(await read(people.james, as("james"))).toMatchObject({
        orgUserId: people.james,
        displayName: "James Park",
        team: false,
        roleName: null,
      });
      expect(await read(people.isla, as("james"))).toMatchObject({
        orgUserId: people.isla,
        displayName: null,
        headline: null,
      });
    });

    it("does not find a person who is not a member of the community", async () => {
      for (const orgUserId of [people.liam, people.noah, people.ruby, outsider, "ou_missing"]) {
        await expect(read(orgUserId, as("james"))).rejects.toBeInstanceOf(NotFoundError);
      }
      await expect(read(people.james, staff, draft)).rejects.toBeInstanceOf(NotFoundError);
    });

    it("does not find anyone for a caller who is not a member of the community", async () => {
      await expect(read(people.james, as("liam", { moderates: true }))).rejects.toBeInstanceOf(
        NotFoundError,
      );
      for (const stranger of ["liam", "noah", "ruby"] as const) {
        await expect(read(people.james, as(stranger))).rejects.toBeInstanceOf(NotFoundError);
      }
      await expect(read(people.james, staff, "cmy_missing")).rejects.toBeInstanceOf(NotFoundError);
      await expect(
        read(people.james, { ...staff, orgId: elsewhere, communities: { reads: nowhere, moderates: nowhere } }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });
  });

  describe("getSpaceMember", () => {
    const read = (who: keyof typeof people, scope: CommunityScope = staff) =>
      queries.getSpaceMember(spaces.clinic, people[who], scope);

    it("reads one placement as the list shows it", async () => {
      for (const row of (await placed()).rows) {
        const one = await queries.getSpaceMember(spaces.clinic, row.orgUserId, staff);
        expect(one).toEqual(row);
        expect(spaceMemberDetailSchema.parse(one)).toEqual(one);
      }
    });

    it("reads the placement of a person who opens every space", async () => {
      expect(await read("oliver")).toMatchObject({
        id: placements.oliver,
        status: "active",
        team: true,
        roleName: "Moderator",
      });
    });

    it("shows a person their own placement whatever its status", async () => {
      expect(await read("emma", as("emma"))).toMatchObject({
        id: placements.emma,
        status: "requested",
      });
      expect(await read("tom", as("tom"))).toMatchObject({ status: "revoked" });
    });

    it("shows a person who opens the space the active placements of others only", async () => {
      expect(await read("lucy", as("james"))).toMatchObject({ id: placements.lucy });
      await expect(read("emma", as("james"))).rejects.toBeInstanceOf(NotFoundError);
      await expect(read("tom", as("james"))).rejects.toBeInstanceOf(NotFoundError);
      await expect(read("james", as("zoe"))).rejects.toBeInstanceOf(NotFoundError);
      await expect(read("james", as("emma"))).rejects.toBeInstanceOf(NotFoundError);
    });

    it("does not find a person without a placement or another organization's placement", async () => {
      await expect(read("zoe")).rejects.toBeInstanceOf(NotFoundError);
      await expect(queries.getSpaceMember(spaces.lounge, people.zoe, staff)).rejects.toBeInstanceOf(
        NotFoundError,
      );
      await expect(read("james", { ...staff, orgId: elsewhere })).rejects.toBeInstanceOf(
        NotFoundError,
      );
    });
  });
});
