import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import { runMigrations } from "../migrate.js";
import { DrizzleContentRepository } from "../repositories/content.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("content search on Postgres", () => {
  let pool: pg.Pool;
  let content: DrizzleContentRepository;
  const org = genId("organization");
  const courses = {
    percent: { id: genId("course"), title: "50% Off Glazes" },
    digits: { id: genId("course"), title: "500 Off Glazes" },
    underscore: { id: genId("course"), title: "Kiln_Basics" },
    letter: { id: genId("course"), title: "KilnxBasics" },
  };

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    content = new DrizzleContentRepository(drizzle(pool));
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    await pool.query(
      "insert into organizations (id, name, slug, created_by) values ($1, 'Clay Works', $1, $2)",
      [org, owner],
    );
    for (const { id, title } of Object.values(courses)) {
      await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'course')", [
        org,
        id,
      ]);
      await pool.query("insert into courses (org_id, id, title, slug) values ($1, $2, $3, $2)", [
        org,
        id,
        title,
      ]);
    }
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("matches '%' and '_' in a content search literally", async () => {
    const search = async (text: string) =>
      (await content.listContentTitles(org, { search: text })).map((row) => row.id);

    await expect(search("0% off")).resolves.toEqual([courses.percent.id]);
    await expect(search("%")).resolves.toEqual([courses.percent.id]);
    await expect(search("n_b")).resolves.toEqual([courses.underscore.id]);
    await expect(search("_")).resolves.toEqual([courses.underscore.id]);
    await expect(search("glazes")).resolves.toEqual([courses.percent.id, courses.digits.id]);
  });
});
