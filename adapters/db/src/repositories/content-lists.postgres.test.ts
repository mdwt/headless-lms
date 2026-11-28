import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import { runMigrations } from "../migrate.js";
import { DrizzleAssetsRepository } from "./assets.js";
import { DrizzleContentRepository } from "./content.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("content lists on Postgres", () => {
  let pool: pg.Pool;
  let content: DrizzleContentRepository;
  let assets: DrizzleAssetsRepository;
  const org = genId("organization");
  const at = "2026-11-01T00:00:00.000Z";
  const ids = {
    course: [genId("course"), genId("course"), genId("course")].sort(),
    download: [genId("download"), genId("download")].sort(),
    community: [genId("community"), genId("community")].sort(),
    bundle: [genId("bundle"), genId("bundle")].sort(),
    asset: [genId("asset"), genId("asset")].sort(),
  };

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    content = new DrizzleContentRepository(drizzle(pool));
    assets = new DrizzleAssetsRepository(drizzle(pool));
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    await pool.query(
      "insert into organizations (id, name, slug, owner_id) values ($1, 'Clay Works', $1, $2)",
      [org, owner],
    );
    for (const [type, table] of [
      ["course", "courses"],
      ["download", "downloads"],
      ["community", "communities"],
    ] as const) {
      for (const id of ids[type]) {
        await pool.query("insert into content_items (org_id, id, type) values ($1, $2, $3)", [
          org,
          id,
          type,
        ]);
        await pool.query(
          `insert into ${table} (org_id, id, title, slug, created_at) values ($1, $2, 'Same', $2, $3)`,
          [org, id, at],
        );
      }
    }
    for (const id of ids.bundle) {
      await pool.query(
        "insert into bundles (org_id, id, name, created_at) values ($1, $2, 'Same', $3)",
        [org, id, at],
      );
    }
    for (const id of ids.asset) {
      await pool.query(
        `insert into assets (org_id, id, key, kind, filename, content_type, size, uploaded_by, created_at)
         values ($1, $2, $2, 'image', 'same.png', 'image/png', 10, 'orm_1', $3)`,
        [org, id, at],
      );
    }
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("breaks ties on id, in the direction of the sort, a page at a time", async () => {
    const page = { page: 1, pageSize: 20 };
    const lists = {
      course: (sort: "createdAt" | "-createdAt") =>
        content.listCourses(org, { ...page, sort }).then((p) => p.rows.map((row) => row.id)),
      download: (sort: "createdAt" | "-createdAt") =>
        content.listDownloads(org, { ...page, sort }).then((p) => p.rows.map((row) => row.id)),
      community: (sort: "createdAt" | "-createdAt") =>
        content.listCommunities(org, { ...page, sort }).then((p) => p.rows.map((row) => row.id)),
      bundle: (sort: "createdAt" | "-createdAt") =>
        content.listBundles(org, { ...page, sort }).then((p) => p.rows.map((row) => row.id)),
      asset: (sort: "createdAt" | "-createdAt") =>
        assets.list(org, { ...page, sort }).then((p) => p.rows.map((row) => row.id)),
    };
    for (const [type, list] of Object.entries(lists) as [keyof typeof ids, typeof lists.course][]) {
      expect(await list("createdAt"), type).toEqual(ids[type]);
      expect(await list("-createdAt"), type).toEqual([...ids[type]].reverse());
    }
    const [first, second] = await Promise.all([
      content.listCourses(org, { page: 1, pageSize: 2, sort: "title" }),
      content.listCourses(org, { page: 2, pageSize: 2, sort: "title" }),
    ]);
    expect([...first.rows, ...second.rows].map((row) => row.id)).toEqual(ids.course);
    expect(first.total).toBe(3);
  });
});
