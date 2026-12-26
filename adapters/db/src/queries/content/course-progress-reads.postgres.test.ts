import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { createFileUrls, fakeAssetLinks } from "@headless-lms/core/assets";
import { orgRoleSet } from "@headless-lms/core/organizations";
import { genId } from "@headless-lms/core/shared/id";
import { noopLogger } from "@headless-lms/core/shared/logger";
import type { ListCoursesQuery } from "@headless-lms/core/types";
import { runMigrations } from "../../migrate.js";
import { DrizzleContentQueries } from "../content.js";
import { categoryLists } from "../testing.js";

const url = process.env.TEST_DATABASE_URL;
const COURSES = 20;
const LESSONS = 20;

type Plan = {
  "Node Type": string;
  "Relation Name"?: string;
  "Actual Rows": number;
  "Actual Loops": number;
  "Rows Removed by Filter"?: number;
  Plans?: Plan[];
};

const nodesOf = (plan: Plan): Plan[] => [plan, ...(plan.Plans ?? []).flatMap(nodesOf)];

describe.skipIf(!url)("lessons read by the course list", () => {
  let pool: pg.Pool;
  const org = genId("organization");
  const viewer = genId("orgUser");
  let sent: { text: string; parameters: unknown[] }[] = [];

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    await pool.query(
      "insert into organizations (id, name, slug, created_by) values ($1, 'Reads', $1, $2)",
      [org, owner],
    );
    for (let c = 0; c < COURSES; c++) {
      const course = genId("course");
      const module = genId("module");
      await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'course')", [
        org,
        course,
      ]);
      await pool.query(
        `insert into courses (org_id, id, title, slug, description, status, category)
         values ($1, $2, $3, $4, '', 'published', 'General')`,
        [org, course, `Course ${c}`, `course-${c}`],
      );
      await pool.query(
        "insert into modules (org_id, id, course_id, title, seq) values ($1, $2, $3, 'Week', 1)",
        [org, module, course],
      );
      for (let l = 0; l < LESSONS; l++) {
        await pool.query(
          "insert into activities (org_id, id, module_id, course_id, seq, settings) values ($1, $2, $3, $4, $5, '{}')",
          [org, genId("activity"), module, course, l],
        );
      }
    }
    await pool.query("analyze activities");
  });

  afterAll(async () => {
    await pool?.query("delete from organizations where id = $1", [org]);
    await pool?.end();
  });

  async function lessonsRead(query: Partial<ListCoursesQuery>): Promise<number> {
    sent = [];
    const recording = {
      query(config: { text: string }, parameters: unknown[]) {
        sent.push({ text: config.text, parameters });
        return pool.query(config, parameters);
      },
    };
    const queries = new DrizzleContentQueries(drizzle({ client: recording as never }), {
      fileUrls: createFileUrls((key) => `https://cdn.test/${key}`),
      links: fakeAssetLinks(),
      roles: orgRoleSet(),
      categoryLists,
      logger: noopLogger,
    });
    const page = await queries.listCourses(
      { page: 1, pageSize: 1, ...query },
      { orgId: org, viewerId: viewer, reads: { org: true, content: [] } },
    );
    expect(page).toMatchObject({ total: COURSES, rows: [{ lessonCount: LESSONS }] });

    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("set local enable_seqscan = off");
      const [{ text, parameters }] = sent as [(typeof sent)[number]];
      const explained = await client.query<{ "QUERY PLAN": [{ Plan: Plan }] }>(
        `explain (analyze, format json) ${text}`,
        parameters,
      );
      const lessons = nodesOf(explained.rows[0]!["QUERY PLAN"][0].Plan).filter(
        (node) => node["Relation Name"] === "activities",
      );
      expect(lessons.map((node) => node["Node Type"])).not.toContain("Seq Scan");
      return lessons.reduce(
        (sum, node) =>
          sum +
          (node["Actual Rows"] + (node["Rows Removed by Filter"] ?? 0)) * node["Actual Loops"],
        0,
      );
    } finally {
      await client.query("rollback");
      client.release();
    }
  }

  it("reads the lessons of the courses on the page only", async () => {
    expect(await lessonsRead({})).toBe(LESSONS);
    expect(await lessonsRead({ sort: "title" })).toBe(LESSONS);
  });

  it("reads each course's own lessons once when the order is by progress", async () => {
    expect(await lessonsRead({ sort: "-progress" })).toBe(COURSES * LESSONS);
  });
});
