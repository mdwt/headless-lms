import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import { runMigrations } from "../migrate.js";
import { DrizzleContentRepository } from "./content.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("activity outline on Postgres", () => {
  let pool: pg.Pool;
  let content: DrizzleContentRepository;
  const org = genId("organization");
  const course = genId("course");
  const module = genId("module");
  const lessons = [
    genId("activity"),
    genId("activity"),
    genId("activity"),
    genId("activity"),
    genId("activity"),
  ];

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    content = new DrizzleContentRepository(drizzle(pool));
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    await pool.query(
      "insert into organizations (id, name, slug, owner_id) values ($1, 'Sourdough School', $1, $2)",
      [org, owner],
    );
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'course')", [
      org,
      course,
    ]);
    await pool.query(
      "insert into courses (org_id, id, title, slug) values ($1, $2, 'Sourdough Basics', $2)",
      [org, course],
    );
    await pool.query(
      "insert into modules (org_id, id, course_id, title, seq) values ($1, $2, $3, 'Starter', 1)",
      [org, module, course],
    );
    const settings = [
      { title: "Feeding", published: true, content: { blocks: ["a".repeat(5000)] } },
      { title: "Shaping", content: { blocks: [] } },
      null,
      ["title", "published"],
      "Proofing",
    ];
    for (const [i, lesson] of lessons.entries()) {
      await pool.query(
        "insert into activities (org_id, id, module_id, course_id, seq, settings) values ($1, $2, $3, $4, $5, $6)",
        [
          org,
          lesson,
          module,
          course,
          i + 1,
          settings[i] === null ? null : JSON.stringify(settings[i]),
        ],
      );
    }
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("orders activities by module position, then position, whatever the module ids", async () => {
    const first = genId("module");
    await pool.query(
      "insert into modules (org_id, id, course_id, title, seq) values ($1, $2, $3, 'Before', 0)",
      [org, first, course],
    );
    const early = genId("activity");
    await pool.query(
      "insert into activities (org_id, id, module_id, course_id, seq, settings) values ($1, $2, $3, $4, 1, $5)",
      [org, early, first, course, JSON.stringify({ title: "Flour" })],
    );
    try {
      const outline = await content.listActivitiesForCourse(org, course, ["title"]);
      expect(outline.map((activity) => activity.id)).toEqual([early, ...lessons]);
      const page = await content.listActivityPage(org, course, { page: 2, pageSize: 2 });
      expect(page.total).toBe(6);
      expect(page.rows.map((activity) => activity.id)).toEqual([lessons[1], lessons[2]]);
      expect(page.rows[0]?.settings).toMatchObject({ content: { blocks: [] } });
    } finally {
      await pool.query("delete from activities where org_id = $1 and id = $2", [org, early]);
      await pool.query("delete from modules where org_id = $1 and id = $2", [org, first]);
    }
  });

  it("keeps only the settings keys asked for, in course order", async () => {
    const outline = await content.listActivitiesForCourse(org, course, ["title", "published"]);
    expect(outline.map((activity) => [activity.id, activity.settings])).toEqual([
      [lessons[0], { title: "Feeding", published: true }],
      [lessons[1], { title: "Shaping" }],
      [lessons[2], null],
      [lessons[3], null],
      [lessons[4], null],
    ]);
  });

  it("keeps every setting without a key list", async () => {
    const full = await content.listActivitiesForCourse(org, course);
    expect(full[0]?.settings).toMatchObject({ content: { blocks: ["a".repeat(5000)] } });
  });
});
