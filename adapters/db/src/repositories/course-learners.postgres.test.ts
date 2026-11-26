import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import { runMigrations } from "../migrate.js";
import { DrizzleAdminRepository } from "./admin.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("course learners on Postgres", () => {
  let pool: pg.Pool;
  let admin: DrizzleAdminRepository;
  const org = genId("organization");
  const course = genId("course");
  const people = {
    sarah: genId("orgUser"),
    james: genId("orgUser"),
    emma: genId("orgUser"),
    tom: genId("orgUser"),
    lucy: genId("orgUser"),
  };
  const lessons = [genId("activity"), genId("activity")];

  async function grant(
    orgUserId: string,
    grantedAt: string,
    options: { status?: "active" | "revoked"; expiresAt?: string; updatedAt?: string } = {},
  ): Promise<void> {
    await pool.query(
      `insert into entitlements (org_id, id, org_user_id, content_id, status, source, granted_at, expires_at, updated_at)
       values ($1, $2, $3, $4, $5, 'checkout', $6, $7, $8)`,
      [
        org,
        genId("entitlement"),
        orgUserId,
        course,
        options.status ?? "active",
        grantedAt,
        options.expiresAt ?? null,
        options.updatedAt ?? grantedAt,
      ],
    );
  }

  async function progress(orgUserId: string, activityId: string, updatedAt: string, done: boolean) {
    await pool.query(
      `insert into progress_records (org_id, id, org_user_id, target_type, target_id, completed_at, updated_at)
       values ($1, $2, $3, 'activity', $4, $5, $6)`,
      [org, genId("progress"), orgUserId, activityId, done ? updatedAt : null, updatedAt],
    );
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    admin = new DrizzleAdminRepository(drizzle(pool));
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    await pool.query(
      "insert into organizations (id, name, slug, owner_id) values ($1, 'Sourdough School', $1, $2)",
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
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'course')", [
      org,
      course,
    ]);
    await pool.query(
      "insert into courses (org_id, id, title, slug) values ($1, $2, 'Sourdough Basics', $2)",
      [org, course],
    );
    const module = genId("module");
    await pool.query(
      "insert into modules (org_id, id, course_id, title, seq) values ($1, $2, $3, 'Starter', 1)",
      [org, module, course],
    );
    for (const [i, lesson] of lessons.entries()) {
      await pool.query(
        "insert into activities (org_id, id, module_id, course_id, seq) values ($1, $2, $3, $4, $5)",
        [org, lesson, module, course, i + 1],
      );
    }

    await grant(people.sarah, "2026-05-01T09:00:00Z");
    await grant(people.james, "2026-05-02T09:00:00Z");
    await grant(people.emma, "2026-05-03T09:00:00Z");
    await grant(people.tom, "2026-05-04T09:00:00Z", { expiresAt: "2026-05-10T09:00:00Z" });
    await grant(people.lucy, "2026-05-05T09:00:00Z", {
      status: "revoked",
      updatedAt: "2026-05-06T12:00:00Z",
    });

    await progress(people.sarah, lessons[0]!, "2026-05-20T09:00:00Z", true);
    await progress(people.sarah, lessons[1]!, "2026-05-21T09:00:00Z", true);
    await progress(people.james, lessons[0]!, "2026-05-25T09:00:00Z", false);
    await progress(people.tom, lessons[0]!, "2026-05-08T09:00:00Z", true);
  });

  afterAll(async () => {
    await pool?.end();
  });

  const names = (rows: { firstName: string | null }[]) => rows.map((row) => row.firstName);

  it("counts learners by grant status and totals the whole course", async () => {
    const page = await admin.courseLearners(org, course, { page: 1, pageSize: 20 });
    expect(page?.counts).toEqual({ active: 3, expired: 1, revoked: 1 });
    expect(page?.total).toBe(5);
    expect(names(page!.rows)).toEqual(["Emma", "James", "Lucy", "Sarah", "Tom"]);
  });

  it("filters by grant status and totals that status, keeping every count", async () => {
    const page = await admin.courseLearners(org, course, {
      page: 1,
      pageSize: 20,
      status: "active",
    });
    expect(names(page!.rows)).toEqual(["Emma", "James", "Sarah"]);
    expect(page?.total).toBe(3);
    expect(page?.counts).toEqual({ active: 3, expired: 1, revoked: 1 });
  });

  it("counts only the learners the search matches", async () => {
    const page = await admin.courseLearners(org, course, { page: 1, pageSize: 20, search: "lucy" });
    expect(page?.counts).toEqual({ active: 0, expired: 0, revoked: 1 });
    expect(page?.total).toBe(1);
  });

  it("sorts by last activity, most recent first, learners without activity last", async () => {
    const page = await admin.courseLearners(org, course, {
      page: 1,
      pageSize: 20,
      sort: "-lastActivityAt",
    });
    expect(names(page!.rows).slice(0, 3)).toEqual(["James", "Sarah", "Tom"]);
    expect(page!.rows.slice(3).every((row) => row.lastActivityAt === null)).toBe(true);
  });

  it("sorts by progress and by grant date", async () => {
    const byProgress = await admin.courseLearners(org, course, {
      page: 1,
      pageSize: 2,
      sort: "-progress",
    });
    expect(names(byProgress!.rows)).toEqual(["Sarah", "Tom"]);
    const newest = await admin.courseLearners(org, course, {
      page: 1,
      pageSize: 1,
      sort: "-grantedAt",
    });
    expect(names(newest!.rows)).toEqual(["Lucy"]);
  });

  it("lists as grant candidates only the students without active access to the course", async () => {
    const page = await admin.listStudents(
      org,
      { page: 1, pageSize: 20, sort: "name", withoutAccessTo: course },
      "member",
    );
    expect(names(page.rows)).toEqual(["Lucy", "Tom"]);
  });

  it("gives a revoked grant's revoke date and none for the others", async () => {
    const page = await admin.courseLearners(org, course, { page: 1, pageSize: 20 });
    const lucy = page!.rows.find((row) => row.id === people.lucy);
    expect(lucy?.status).toBe("revoked");
    expect(lucy?.revokedAt).toBe("2026-05-06T12:00:00.000Z");
    expect(
      page!.rows.filter((row) => row.id !== people.lucy).every((row) => row.revokedAt === null),
    ).toBe(true);
  });
});
