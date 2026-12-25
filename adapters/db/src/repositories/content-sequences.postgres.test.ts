import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import { runMigrations } from "../migrate.js";
import { DrizzleContentRepository } from "./content.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("ordered collection sequences", () => {
  let pool: pg.Pool;
  let repo: DrizzleContentRepository;
  const org = genId("organization");
  const course = genId("course");

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url, max: 4 });
    repo = new DrizzleContentRepository(drizzle(pool));
    const user = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@test`]);
    await pool.query(
      "insert into organizations (id, name, slug, created_by) values ($1, 'Clay Works', $1, $2)",
      [org, user],
    );
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'course')", [
      org,
      course,
    ]);
    await pool.query(
      "insert into courses (org_id, id, title, slug, status) values ($1, $2, 'Wheel throwing', $2, 'draft')",
      [org, course],
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("waits for the course lock and gives two creates distinct sequences", async () => {
    const gate = await pool.connect();
    let creating: Promise<{ seq: number }[]> | undefined;
    try {
      await gate.query("begin");
      await gate.query("select id from courses where org_id = $1 and id = $2 for update", [
        org,
        course,
      ]);
      let inserted = false;
      creating = repo.createModule(org, course, "Concurrent").then((rows) => {
        inserted = true;
        return rows;
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(inserted).toBe(false);
      await gate.query(
        "insert into modules (org_id, id, course_id, title, seq) values ($1, $2, $3, 'Gate', 0)",
        [org, genId("module"), course],
      );
      await gate.query("commit");
      const rows = await creating;
      expect(inserted).toBe(true);
      expect(rows.map((row) => row.seq).sort((a, b) => a - b)).toEqual([0, 1]);
    } finally {
      await gate.query("rollback").catch(() => undefined);
      gate.release();
      await creating?.catch(() => undefined);
    }
  });
});
