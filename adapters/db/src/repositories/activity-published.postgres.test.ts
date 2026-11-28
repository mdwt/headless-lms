import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import { genId } from "@headless-lms/core/shared/id";
import { runMigrations } from "../migrate.js";
import { DrizzleAdminRepository } from "./admin.js";
import { DrizzleMemberRepository } from "./member.js";
import { DrizzleEntitlementsRepository } from "./entitlements.js";
import { DrizzleOrganizationsRepository } from "./organizations.js";
import { activityPublished } from "./activity-published.js";

const url = process.env.TEST_DATABASE_URL;

const SETTINGS = {
  missing: {},
  true: { published: true },
  false: { published: false },
  stringFalse: { published: "false" },
  draft: { published: "draft" },
};

describe.skipIf(!url)("published lessons on Postgres", () => {
  let pool: pg.Pool;
  let admin: DrizzleAdminRepository;
  let grants: DrizzleEntitlementsRepository;
  let orgs: DrizzleOrganizationsRepository;
  let member: DrizzleMemberRepository;
  const org = genId("organization");
  const course = genId("course");
  const sarah = genId("orgUser");
  const lessons = Object.fromEntries(
    Object.keys(SETTINGS).map((key) => [key, genId("activity")]),
  ) as Record<keyof typeof SETTINGS, string>;

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    const db = drizzle(pool);
    admin = new DrizzleAdminRepository(db);
    grants = new DrizzleEntitlementsRepository(db);
    orgs = new DrizzleOrganizationsRepository(db);
    member = new DrizzleMemberRepository(db);
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    await pool.query(
      "insert into organizations (id, name, slug, owner_id) values ($1, 'Sourdough School', $1, $2)",
      [org, owner],
    );
    const user = genId("user");
    await pool.query("insert into users (id, email, first_name) values ($1, $2, 'Sarah')", [
      user,
      `${user}@test`,
    ]);
    await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
      org,
      sarah,
      user,
    ]);
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'course')", [
      org,
      course,
    ]);
    await pool.query(
      "insert into courses (org_id, id, title, slug, status) values ($1, $2, 'Sourdough Basics', $2, 'published')",
      [org, course],
    );
    const module = genId("module");
    await pool.query(
      "insert into modules (org_id, id, course_id, title, seq) values ($1, $2, $3, 'Starter', 1)",
      [org, module, course],
    );
    for (const [i, [key, lesson]] of Object.entries(lessons).entries()) {
      await pool.query(
        "insert into activities (org_id, id, module_id, course_id, seq, settings) values ($1, $2, $3, $4, $5, $6)",
        [org, lesson, module, course, i + 1, SETTINGS[key as keyof typeof SETTINGS]],
      );
      await pool.query(
        `insert into progress_records (org_id, id, org_user_id, target_type, target_id, completed_at)
         values ($1, $2, $3, 'activity', $4, now())`,
        [org, genId("progress"), sarah, lesson],
      );
    }
    await pool.query(
      `insert into progress_records (org_id, id, org_user_id, target_type, target_id, completed_activities, last_activity_at)
       values ($1, $2, $3, 'course', $4, 4, now())`,
      [org, genId("progress"), sarah, course],
    );
    await pool.query(
      `insert into entitlements (org_id, id, org_user_id, content_id, status, source)
       values ($1, $2, $3, $4, 'active', 'manual')`,
      [org, genId("entitlement"), sarah, course],
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("treat only a JSON false as unpublished, the rule progress counts lessons by", async () => {
    const result = await drizzle(pool).execute(
      sql`select id, ${activityPublished(sql`settings`)} as published from activities where org_id = ${org}`,
    );
    const rows = result.rows as { id: string; published: boolean }[];
    const progressRule = (settings: { published?: unknown }) => settings.published !== false;
    expect(Object.fromEntries(rows.map((row) => [row.id, row.published]))).toEqual(
      Object.fromEntries(
        Object.entries(lessons).map(([key, id]) => [
          id,
          progressRule(SETTINGS[key as keyof typeof SETTINGS]),
        ]),
      ),
    );
    expect(rows.filter((row) => !row.published).map((row) => row.id)).toEqual([lessons.false]);
  });

  it("count the same published lessons on every admin and member read, whatever the settings hold", async () => {
    const learners = await grants.courseLearners(org, course, { page: 1, pageSize: 20 });
    expect(learners?.rows.map((row) => [row.totalActivities, row.progress])).toEqual([[4, 100]]);
    const analytics = await admin.courseAnalytics(org, course);
    expect(analytics?.activities.map((row) => row.activityId).sort()).toEqual(
      [lessons.missing, lessons.true, lessons.stringFalse, lessons.draft].sort(),
    );
    const student = await admin.studentAnalytics(org, sarah);
    expect(student?.courses.map((row) => [row.totalActivities, row.completedActivities])).toEqual([
      [4, 4],
    ]);
    const page = await orgs.studentPage(org, {
      page: 1,
      pageSize: 20,
      students: true,
      memberRoleKey: "member",
    });
    expect(page?.rows.find((row) => row.id === sarah)?.avgProgress).toBe(100);
    const held = await member.courses(org, sarah, { page: 1, pageSize: 20 });
    expect(held.rows.map((row) => [row.totalActivities, row.completedActivities])).toEqual([
      [4, 4],
    ]);
  });
});
