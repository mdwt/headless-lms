import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import { runMigrations } from "../../migrate.js";
import { DrizzleIdentityRepository } from "../identity.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("a person's devices, paged on Postgres", () => {
  let pool: pg.Pool;
  let repo: DrizzleIdentityRepository;
  const org = genId("organization");
  const sarah = genId("user");
  const james = genId("user");
  const ids = { phone: "", tablet: "", laptop: "", desk: "" };

  async function device(userId: string, token: string, createdAt: string, lastSeenAt: string) {
    const id = genId("device");
    await pool.query(
      `insert into devices (org_id, id, user_id, provider, token, created_at, last_seen_at)
       values ($1, $2, $3, 'fcm', $4, $5, $6)`,
      [org, id, userId, token, createdAt, lastSeenAt],
    );
    return id;
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    repo = new DrizzleIdentityRepository(drizzle(pool));
    await pool.query("insert into users (id, email) values ($1, $2), ($3, $4)", [
      sarah,
      `${sarah}@test`,
      james,
      `${james}@test`,
    ]);
    await pool.query(
      "insert into organizations (id, name, slug, owner_id) values ($1, 'Clay Studio', $1, $2)",
      [org, sarah],
    );
    for (const userId of [sarah, james]) {
      await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
        org,
        genId("orgUser"),
        userId,
      ]);
    }
    ids.phone = await device(sarah, "phone", "2026-01-01T00:00:00Z", "2026-11-03T00:00:00Z");
    ids.tablet = await device(sarah, "tablet", "2026-02-01T00:00:00Z", "2026-11-01T00:00:00Z");
    ids.laptop = await device(sarah, "laptop", "2026-03-01T00:00:00Z", "2026-11-05T00:00:00Z");
    ids.desk = await device(james, "desk", "2026-01-01T00:00:00Z", "2026-11-09T00:00:00Z");
  });

  afterAll(async () => {
    await pool?.end();
  });

  const tokens = async (query: Parameters<DrizzleIdentityRepository["findDevicePage"]>[2]) =>
    (await repo.findDevicePage(org, sarah, query)).rows.map((row) => row.token);

  it("pages the person's own devices, most recently seen first by default", async () => {
    const page = await repo.findDevicePage(org, sarah, { page: 1, pageSize: 2 });
    expect(page.rows.map((row) => row.id)).toEqual([ids.laptop, ids.phone]);
    expect(page.total).toBe(3);
    expect(await tokens({ page: 2, pageSize: 2 })).toEqual(["tablet"]);
    expect((await repo.findDevicePage(org, james, { page: 1, pageSize: 20 })).total).toBe(1);
  });

  it("sorts by when the device was first registered or last seen", async () => {
    expect(await tokens({ page: 1, pageSize: 20, sort: "createdAt" })).toEqual([
      "phone",
      "tablet",
      "laptop",
    ]);
    expect(await tokens({ page: 1, pageSize: 20, sort: "lastSeenAt" })).toEqual([
      "tablet",
      "phone",
      "laptop",
    ]);
  });
});
