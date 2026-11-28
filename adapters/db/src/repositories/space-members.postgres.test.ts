import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import { runMigrations } from "../migrate.js";
import type { OrganizationServiceImpl } from "@headless-lms/core/organizations";
import type { SpaceMembersQuery } from "@headless-lms/core/entitlements";
import type { Actor } from "@headless-lms/core/shared/actor";
import { DrizzleEntitlementsRepository } from "./entitlements.js";
import { adminReportsOn } from "./testing.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("space members on Postgres", () => {
  let pool: pg.Pool;
  let organizations: OrganizationServiceImpl;
  let repo: DrizzleEntitlementsRepository;
  let system: Actor;
  const none = { org: [], item: [] };
  const org = genId("organization");
  const community = genId("community");
  const space = genId("space");
  const people = {
    emma: genId("orgUser"),
    oliver: genId("orgUser"),
    sophie: genId("orgUser"),
    daniel: genId("orgUser"),
    grace: genId("orgUser"),
    henry: genId("orgUser"),
  };

  async function place(
    orgUserId: string,
    status: "requested" | "invited" | "active" | "revoked",
    createdAt: string,
  ): Promise<void> {
    await pool.query(
      `insert into space_members (org_id, id, community_id, space_id, org_user_id, status, source, created_at)
       values ($1, $2, $3, $4, $5, $6, 'manual', $7)`,
      [org, genId("spaceMember"), community, space, orgUserId, status, createdAt],
    );
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    const reports = adminReportsOn(drizzle(pool));
    organizations = reports.organizations;
    repo = new DrizzleEntitlementsRepository(drizzle(pool));
    system = reports.organizations.systemActor(org);
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    await pool.query(
      "insert into organizations (id, name, slug, owner_id) values ($1, 'Bakers Circle', $1, $2)",
      [org, owner],
    );
    for (const [name, orgUserId] of Object.entries(people)) {
      const user = genId("user");
      await pool.query("insert into users (id, email, first_name) values ($1, $2, $3)", [
        user,
        `${name}.${org}@test`,
        name[0]!.toUpperCase() + name.slice(1),
      ]);
      await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
        org,
        orgUserId,
        user,
      ]);
    }
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'community')", [
      org,
      community,
    ]);
    await pool.query(
      "insert into communities (org_id, id, title, slug) values ($1, $2, 'Bakers Circle', $2)",
      [org, community],
    );
    await pool.query(
      "insert into spaces (org_id, id, community_id, name, seq, access_rule) values ($1, $2, $3, 'Advanced', 1, 'members_only')",
      [org, space, community],
    );
    await place(people.emma, "active", "2026-05-01T09:00:00Z");
    await place(people.oliver, "requested", "2026-05-02T09:00:00Z");
    await place(people.sophie, "active", "2026-05-03T09:00:00Z");
    await place(people.daniel, "invited", "2026-05-04T09:00:00Z");
    await place(people.henry, "revoked", "2026-05-05T09:00:00Z");
    for (const orgUserId of Object.values(people)) {
      await pool.query(
        `insert into entitlements (org_id, id, org_user_id, content_id, status, source)
         values ($1, $2, $3, $4, 'active', 'checkout')`,
        [org, genId("entitlement"), orgUserId, community],
      );
    }
  });

  afterAll(async () => {
    await pool?.end();
  });

  const PAGE = { page: 1, pageSize: 20 };
  const list = (query: Partial<SpaceMembersQuery>) =>
    repo.listSpaceMembers(org, space, {
      ...PAGE,
      communityId: community,
      openers: { readers: none, moderators: none },
      searchBy: "admin",
      sort: { field: "createdAt", direction: "asc" },
      ...query,
    });
  const ids = (page: { rows: { orgUserId: string }[] }) => page.rows.map((row) => row.orgUserId);

  it("pages the places oldest first, ties on id", async () => {
    const page = await list({ page: 1, pageSize: 2 });
    expect(page.total).toBe(5);
    expect(ids(page)).toEqual([people.emma, people.oliver]);
    const next = await list({ page: 2, pageSize: 2 });
    expect(ids(next)).toEqual([people.sophie, people.daniel]);
    const beyond = await list({ page: 9, pageSize: 2 });
    expect(beyond).toEqual({ rows: [], total: 5, page: 9, pageSize: 2 });
    const newest = await list({ sort: { field: "createdAt", direction: "desc" } });
    expect(ids(newest)[0]).toBe(people.henry);
  });

  it("filters by status and leaves out who opens every space", async () => {
    await pool.query(
      `insert into role_assignments (org_id, id, org_user_id, role_key, assigned_by)
       values ($1, $2, $3, 'reader', 'system')`,
      [org, genId("roleAssignment"), people.sophie],
    );
    try {
      const active = await list({
        statuses: ["active"],
        openers: { readers: { org: ["reader"], item: [] }, moderators: none },
      });
      expect(ids(active)).toEqual([people.emma]);
      expect(active.total).toBe(1);
      const kept = await list({ statuses: ["active"] });
      expect(ids(kept)).toEqual([people.emma, people.sophie]);
    } finally {
      await pool.query("delete from role_assignments where org_id = $1 and org_user_id = $2", [
        org,
        people.sophie,
      ]);
    }
  });

  it("keeps only the people a search matched", async () => {
    const found = await list({ search: "daniel." });
    expect(ids(found)).toEqual([people.daniel]);
    expect(found.total).toBe(1);
    expect(found.rows[0]?.profile).toMatchObject({ firstName: "Daniel" });
    await expect(list({ search: "daniel.", searchBy: "names" })).resolves.toMatchObject({
      total: 0,
    });
    await expect(list({ search: "DAN", searchBy: "names" })).resolves.toMatchObject({ total: 1 });
  });

  it("sorts by name both ways in the order organizations gives", async () => {
    const ascending = await list({ sort: { field: "name", direction: "asc" } });
    expect(ids(ascending)).toEqual([
      people.daniel,
      people.emma,
      people.henry,
      people.oliver,
      people.sophie,
    ]);
    const descending = await list({ sort: { field: "name", direction: "desc" } });
    expect(ids(descending)).toEqual([
      people.sophie,
      people.oliver,
      people.henry,
      people.emma,
      people.daniel,
    ]);
    expect(descending.total).toBe(5);
  });

  it("sorts by status, then by when the place was made", async () => {
    const page = await list({ sort: { field: "status", direction: "asc" } });
    expect(ids(page)).toEqual([
      people.emma,
      people.sophie,
      people.daniel,
      people.oliver,
      people.henry,
    ]);
  });

  it("counts the places per status, leaving out who opens every space", async () => {
    await expect(repo.spaceMemberCounts(org, space, [])).resolves.toEqual({
      requested: 1,
      invited: 1,
      active: 2,
      revoked: 1,
    });
    await expect(repo.spaceMemberCounts(org, space, [people.sophie])).resolves.toEqual({
      requested: 1,
      invited: 1,
      active: 1,
      revoked: 1,
    });
  });

  it("lists as space candidates the community members with no open place in it", async () => {
    const page = await organizations.listCommunityMembers(
      community,
      { page: 1, pageSize: 20, notInSpace: space },
      system,
    );
    expect(page?.rows.map((row) => row.firstName)).toEqual(["Grace", "Henry"]);
    await pool.query(
      `insert into role_assignments (org_id, id, org_user_id, role_key, assigned_by)
       values ($1, $2, $3, 'admin', 'system')`,
      [org, genId("roleAssignment"), people.grace],
    );
    try {
      const withoutOpeners = await organizations.listCommunityMembers(
        community,
        { page: 1, pageSize: 20, notInSpace: space },
        system,
      );
      expect(withoutOpeners?.rows.map((row) => row.firstName)).toEqual(["Henry"]);
      const everyone = await organizations.listCommunityMembers(community, PAGE, system);
      expect(
        everyone.rows
          .filter((row) => row.opensEverySpace)
          .map((row) => [row.firstName, row.team, row.roleName]),
      ).toEqual([["Grace", true, "Admin"]]);
    } finally {
      await pool.query("delete from role_assignments where org_id = $1 and org_user_id = $2", [
        org,
        people.grace,
      ]);
    }
  });
});
