import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import { runMigrations } from "../migrate.js";
import type { AdminReportServiceImpl } from "@headless-lms/core/reporting/admin";
import type { EntitlementsServiceImpl } from "@headless-lms/core/entitlements";
import type { OrganizationServiceImpl } from "@headless-lms/core/organizations";
import type { Actor } from "@headless-lms/core/shared/actor";
import { adminReportsOn } from "./testing.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("course learners on Postgres", () => {
  let pool: pg.Pool;
  let admin: AdminReportServiceImpl;
  let grants: EntitlementsServiceImpl;
  let organizations: OrganizationServiceImpl;
  let system: Actor;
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
    options: { status?: "active" | "revoked"; expiresAt?: string; revokedAt?: string } = {},
  ): Promise<void> {
    await pool.query(
      `insert into entitlements (org_id, id, org_user_id, content_id, status, source, granted_at, expires_at, revoked_at)
       values ($1, $2, $3, $4, $5, 'checkout', $6, $7, $8)`,
      [
        org,
        genId("entitlement"),
        orgUserId,
        course,
        options.status ?? "active",
        grantedAt,
        options.expiresAt ?? null,
        options.revokedAt ?? null,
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

  async function courseRecord(orgUserId: string, completed: number, lastActivityAt: string) {
    await pool.query(
      `insert into progress_records (org_id, id, org_user_id, target_type, target_id, completed_activities, last_activity_at, updated_at)
       values ($1, $2, $3, 'course', $4, $5, $6, $6)`,
      [org, genId("progress"), orgUserId, course, completed, lastActivityAt],
    );
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    const reports = adminReportsOn(drizzle(pool));
    admin = reports.admin;
    grants = reports.grants;
    organizations = reports.organizations;
    system = reports.organizations.systemActor(org);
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
      revokedAt: "2026-05-06T12:00:00Z",
    });

    await progress(people.sarah, lessons[0]!, "2026-05-20T09:00:00Z", true);
    await progress(people.sarah, lessons[1]!, "2026-05-21T09:00:00Z", true);
    await progress(people.james, lessons[0]!, "2026-05-25T09:00:00Z", false);
    await progress(people.tom, lessons[0]!, "2026-05-08T09:00:00Z", true);
    await courseRecord(people.sarah, 2, "2026-05-21T09:00:00Z");
    await courseRecord(people.james, 0, "2026-05-25T09:00:00Z");
    await courseRecord(people.tom, 1, "2026-05-08T09:00:00Z");
  });

  afterAll(async () => {
    await pool?.end();
  });

  const names = (rows: { firstName: string | null }[]) => rows.map((row) => row.firstName);

  it("totals the whole course and counts learners by grant status on the summary", async () => {
    const page = await grants.listCourseLearners(course, { page: 1, pageSize: 20 }, system);
    expect(page).not.toHaveProperty("counts");
    expect(page?.total).toBe(5);
    const summary = await admin.courseSummary(course, system);
    expect(summary.learners).toEqual({ active: 3, expired: 1, revoked: 1 });
    expect(summary.comments).toEqual({ pending: 0, published: 0, removed: 0, reported: 0 });
    expect(names(page!.rows)).toEqual(["Emma", "James", "Lucy", "Sarah", "Tom"]);
  });

  it("filters by grant status and totals that status, keeping every count", async () => {
    const page = await grants.listCourseLearners(
      course,
      {
        page: 1,
        pageSize: 20,
        status: "active",
      },
      system,
    );
    expect(names(page!.rows)).toEqual(["Emma", "James", "Sarah"]);
    expect(page?.total).toBe(3);
  });

  it("totals only the learners the search matches", async () => {
    const page = await grants.listCourseLearners(
      course,
      { page: 1, pageSize: 20, search: "lucy" },
      system,
    );
    expect(page?.total).toBe(1);
    const revoked = await grants.listCourseLearners(
      course,
      { page: 1, pageSize: 1, search: "lucy", status: "revoked" },
      system,
    );
    expect(revoked?.total).toBe(1);
  });

  it("refuses the summary of a course that does not exist", async () => {
    await expect(admin.courseSummary(genId("course"), system)).rejects.toThrow("not found");
  });

  it("sorts by name both ways, ties on id, and by email", async () => {
    const descending = await grants.listCourseLearners(
      course,
      { page: 1, pageSize: 20, sort: "-name" },
      system,
    );
    expect(names(descending!.rows)).toEqual(["Tom", "Sarah", "Lucy", "James", "Emma"]);
    const byEmail = await grants.listCourseLearners(
      course,
      { page: 1, pageSize: 2, sort: "email" },
      system,
    );
    expect(names(byEmail!.rows)).toEqual(["Emma", "James"]);
  });

  it("sorts by last activity, most recent first, learners without activity last", async () => {
    const page = await grants.listCourseLearners(
      course,
      {
        page: 1,
        pageSize: 20,
        sort: "-lastActivityAt",
      },
      system,
    );
    expect(names(page!.rows).slice(0, 3)).toEqual(["James", "Sarah", "Tom"]);
    expect(page!.rows.slice(3).every((row) => row.lastActivityAt === null)).toBe(true);
  });

  it("sorts by progress and by grant date", async () => {
    const byProgress = await grants.listCourseLearners(
      course,
      {
        page: 1,
        pageSize: 2,
        sort: "-progress",
      },
      system,
    );
    expect(names(byProgress!.rows)).toEqual(["Sarah", "Tom"]);
    const newest = await grants.listCourseLearners(
      course,
      {
        page: 1,
        pageSize: 1,
        sort: "-grantedAt",
      },
      system,
    );
    expect(names(newest!.rows)).toEqual(["Lucy"]);
  });

  it("lists as grant candidates only the students without active access to the course", async () => {
    const page = await organizations.listStudents(
      { page: 1, pageSize: 20, sort: "name", withoutAccessTo: course },
      system,
    );
    expect(names(page.rows)).toEqual(["Lucy", "Tom"]);
  });

  it("refuses grant candidates for a product that does not exist", async () => {
    await expect(
      organizations.listStudents(
        { page: 1, pageSize: 20, withoutAccessTo: genId("course") },
        system,
      ),
    ).rejects.toThrow("Content not found");
  });

  it("reads progress and last activity from the learner's course record", async () => {
    const page = await grants.listCourseLearners(course, { page: 1, pageSize: 20 }, system);
    const of = (id: string) => page!.rows.find((row) => row.id === id);
    expect(of(people.sarah)).toMatchObject({
      completedActivities: 2,
      totalActivities: 2,
      progress: 100,
      lastActivityAt: "2026-05-21T09:00:00.000Z",
    });
    expect(of(people.emma)).toMatchObject({
      completedActivities: 0,
      progress: 0,
      lastActivityAt: null,
    });
    const leastFirst = await grants.listCourseLearners(
      course,
      { page: 1, pageSize: 20, sort: "progress" },
      system,
    );
    expect(names(leastFirst!.rows).slice(-2)).toEqual(["Tom", "Sarah"]);
    const oldest = await grants.listCourseLearners(
      course,
      { page: 1, pageSize: 20, sort: "lastActivityAt" },
      system,
    );
    expect(names(oldest!.rows).slice(0, 3)).toEqual(["Tom", "Sarah", "James"]);
    expect(oldest!.rows.slice(3).every((row) => row.lastActivityAt === null)).toBe(true);
  });

  it("gives a revoked grant's revoke date and none for the others", async () => {
    const page = await grants.listCourseLearners(course, { page: 1, pageSize: 20 }, system);
    const lucy = page!.rows.find((row) => row.id === people.lucy);
    expect(lucy?.status).toBe("revoked");
    expect(lucy?.revokedAt).toBe("2026-05-06T12:00:00.000Z");
    expect(
      page!.rows.filter((row) => row.id !== people.lucy).every((row) => row.revokedAt === null),
    ).toBe(true);
  });
});
