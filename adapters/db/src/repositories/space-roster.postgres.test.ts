import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import { runMigrations } from "../migrate.js";
import { DrizzleAdminRepository } from "./admin.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("space roster on Postgres", () => {
  let pool: pg.Pool;
  let admin: DrizzleAdminRepository;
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
    admin = new DrizzleAdminRepository(drizzle(pool));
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

  it("pages the places with each person's name and email, oldest first", async () => {
    const page = await admin.spaceRoster(org, community, space, {
      page: 1,
      pageSize: 2,
      excluding: [],
    });
    expect(page?.total).toBe(5);
    expect(page?.rows.map((row) => [row.firstName, row.email, row.status])).toEqual([
      ["Emma", `emma.${org}@test`, "active"],
      ["Oliver", `oliver.${org}@test`, "requested"],
    ]);
    expect(page?.rows[0]?.placementId).toMatch(/.+/);
  });

  it("filters by status, searches by name or email, and leaves out who opens every space", async () => {
    const active = await admin.spaceRoster(org, community, space, {
      page: 1,
      pageSize: 20,
      status: "active",
      excluding: [people.sophie],
    });
    expect(active?.rows.map((row) => row.firstName)).toEqual(["Emma"]);
    expect(active?.total).toBe(1);
    const found = await admin.spaceRoster(org, community, space, {
      page: 1,
      pageSize: 20,
      search: "daniel.",
      excluding: [],
    });
    expect(found?.rows.map((row) => row.firstName)).toEqual(["Daniel"]);
  });

  it("counts places per status among those the search matches, whatever the status filter is", async () => {
    const active = await admin.spaceRoster(org, community, space, {
      page: 1,
      pageSize: 1,
      status: "active",
      excluding: [],
    });
    expect(active?.counts).toEqual({ requested: 1, invited: 1, active: 2, revoked: 1 });
    expect(active?.total).toBe(2);
    expect(active?.rows).toHaveLength(1);
    const searched = await admin.spaceRoster(org, community, space, {
      page: 1,
      pageSize: 20,
      search: "Oliver",
      excluding: [people.sophie],
    });
    expect(searched?.counts).toEqual({ requested: 1, invited: 0, active: 0, revoked: 0 });
    expect(searched?.total).toBe(1);
  });

  it("lists as space candidates the community members with no open place in it", async () => {
    const page = await admin.communityMembers(org, community, {
      page: 1,
      pageSize: 20,
      notInSpace: space,
    });
    expect(page?.rows.map((row) => row.firstName)).toEqual(["Grace", "Henry"]);
    const withoutOpeners = await admin.communityMembers(org, community, {
      page: 1,
      pageSize: 20,
      notInSpace: space,
      excluding: [people.grace],
    });
    expect(withoutOpeners?.rows.map((row) => row.firstName)).toEqual(["Henry"]);
  });

  it("answers null for a space outside the community", async () => {
    await expect(
      admin.spaceRoster(org, genId("community"), space, { page: 1, pageSize: 20, excluding: [] }),
    ).resolves.toBeNull();
  });
});
