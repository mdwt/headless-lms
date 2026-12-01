import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { orgRoleSet } from "@headless-lms/core/organizations";
import { genId } from "@headless-lms/core/shared/id";
import { runMigrations } from "../../migrate.js";
import { DrizzleNotificationTexts } from "../automations.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("notification texts on Postgres", () => {
  let pool: pg.Pool;
  let texts: DrizzleNotificationTexts;
  const org = genId("organization");
  const elsewhere = genId("organization");
  const run = genId("user").slice(-8).toLowerCase();
  const people = {
    sarah: genId("orgUser"),
    james: genId("orgUser"),
    ivy: genId("orgUser"),
    noah: genId("orgUser"),
  };
  const community = genId("community");
  const spaces = { lobby: genId("space"), secret: genId("space"), invited: genId("space") };

  async function person(
    orgUserId: string,
    names: [string, string],
    extra: { displayName?: string; status?: "active" | "invited"; orgId?: string } = {},
  ) {
    const userId = genId("user");
    await pool.query(
      "insert into users (id, external_id, email, first_name, last_name) values ($1, $2, $3, $4, $5)",
      [userId, `ba_${userId}`, `${names[0].toLowerCase()}.${run}@example.com`, ...names],
    );
    await pool.query(
      "insert into org_users (org_id, id, user_id, status) values ($1, $2, $3, $4)",
      [extra.orgId ?? org, orgUserId, userId, extra.status ?? "active"],
    );
    if (extra.displayName) {
      await pool.query("insert into user_profiles (user_id, display_name) values ($1, $2)", [
        userId,
        extra.displayName,
      ]);
    }
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    texts = new DrizzleNotificationTexts(drizzle(pool), orgRoleSet());
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    for (const id of [org, elsewhere]) {
      await pool.query(
        "insert into organizations (id, name, slug, created_by) values ($1, 'Spanish in 90 Days', $1, $2)",
        [id, owner],
      );
    }
    await person(people.sarah, ["Sarah", "Lee"], { displayName: "  Sarah L  " });
    await person(people.james, ["James", "Park"]);
    await person(people.ivy, ["Ivy", "Moss"], { status: "invited" });
    await person(people.noah, ["Noah", "Hill"], { orgId: elsewhere });
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'community')", [
      org,
      community,
    ]);
    await pool.query(
      "insert into communities (org_id, id, title, slug, status) values ($1, $2, 'Spring cohort', $2, 'published')",
      [org, community],
    );
    for (const [id, name, rule, seq] of [
      [spaces.invited, "Workshop", "by_invite", 2],
      [spaces.lobby, "Lobby", "all_members", 0],
      [spaces.secret, "Staff room", "by_invite", 1],
    ] as const) {
      await pool.query(
        "insert into spaces (org_id, id, community_id, name, seq, access_rule) values ($1, $2, $3, $4, $5, $6)",
        [org, id, community, name, seq, rule],
      );
    }
    await pool.query(
      `insert into space_members (org_id, id, community_id, space_id, org_user_id, status)
       values ($1, $2, $3, $4, $5, 'active')`,
      [org, genId("spaceMember"), community, spaces.invited, people.sarah],
    );
    for (const orgUserId of [people.sarah, people.ivy]) {
      await pool.query(
        `insert into entitlements (org_id, id, org_user_id, content_id, status, source)
         values ($1, $2, $3, $4, 'active', 'manual')`,
        [org, genId("entitlement"), orgUserId, community],
      );
    }
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  it("names people by display name, else first and last name, and leaves out anyone unnamed", async () => {
    await expect(
      texts.displayNames(org, [people.sarah, people.james, people.ivy, people.noah, "ou_gone"]),
    ).resolves.toEqual({ [people.sarah]: "Sarah L", [people.james]: "James Park" });
    await expect(texts.displayNames(org, [])).resolves.toEqual({});
  });

  it("names the spaces of the organization", async () => {
    await expect(texts.spaceNames(org, [spaces.lobby, spaces.secret])).resolves.toEqual({
      [spaces.lobby]: "Lobby",
      [spaces.secret]: "Staff room",
    });
    await expect(texts.spaceNames(elsewhere, [spaces.lobby])).resolves.toEqual({});
  });

  it("names the spaces a person opens in space order, and none for someone not active", async () => {
    await expect(texts.openSpaceNames(org, people.sarah, community)).resolves.toEqual([
      "Lobby",
      "Workshop",
    ]);
    await expect(texts.openSpaceNames(org, people.james, community)).resolves.toEqual([]);
    await expect(texts.openSpaceNames(org, people.ivy, community)).resolves.toEqual([]);
    await expect(texts.openSpaceNames(elsewhere, people.sarah, community)).resolves.toEqual([]);
  });
});
