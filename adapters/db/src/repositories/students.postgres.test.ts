import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import { runMigrations } from "../migrate.js";
import type { AdminReportServiceImpl, StudentSort } from "@headless-lms/core/reporting/admin";
import type { Actor } from "@headless-lms/core/shared/actor";
import { DrizzleAdminRepository } from "./admin.js";
import { adminReportsOn } from "./testing.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("students list on Postgres", () => {
  let pool: pg.Pool;
  let admin: DrizzleAdminRepository;
  const org = genId("organization");
  const people = {
    sarah: genId("orgUser"),
    james: genId("orgUser"),
    emma: genId("orgUser"),
    tom: genId("orgUser"),
  };

  async function course(title: string, published: number, unpublished = 0): Promise<string[]> {
    const id = genId("course");
    const moduleId = genId("module");
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'course')", [
      org,
      id,
    ]);
    await pool.query("insert into courses (org_id, id, title, slug) values ($1, $2, $3, $2)", [
      org,
      id,
      title,
    ]);
    await pool.query(
      "insert into modules (org_id, id, course_id, title, seq) values ($1, $2, $3, 'Week 1', 1)",
      [org, moduleId, id],
    );
    const activities: string[] = [];
    for (let seq = 1; seq <= published + unpublished; seq++) {
      const activity = genId("activity");
      await pool.query(
        "insert into activities (org_id, id, module_id, course_id, seq, settings) values ($1, $2, $3, $4, $5, $6)",
        [org, activity, moduleId, id, seq, JSON.stringify({ published: seq <= published })],
      );
      activities.push(activity);
    }
    return [id, ...activities];
  }

  async function grant(
    orgUserId: string,
    target: { contentId?: string; bundleId?: string },
    status: "active" | "revoked" = "active",
  ): Promise<void> {
    await pool.query(
      `insert into entitlements (org_id, id, org_user_id, content_id, bundle_id, status, source, revoked_at)
       values ($1, $2, $3, $4, $5, $6, 'manual', case when $6 = 'revoked' then now() end)`,
      [
        org,
        genId("entitlement"),
        orgUserId,
        target.contentId ?? null,
        target.bundleId ?? null,
        status,
      ],
    );
  }

  async function progress(
    orgUserId: string,
    activityId: string,
    completed: boolean,
    updatedAt: string,
  ): Promise<void> {
    await pool.query(
      `insert into progress_records (org_id, id, org_user_id, target_type, target_id, completed_at, updated_at)
       values ($1, $2, $3, 'activity', $4, $5, $6)`,
      [org, genId("progress"), orgUserId, activityId, completed ? updatedAt : null, updatedAt],
    );
  }

  async function list(sort?: StudentSort) {
    const page = await admin.listStudents(org, { page: 1, pageSize: 20, ...(sort && { sort }) });
    return page!.rows;
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    admin = new DrizzleAdminRepository(drizzle(pool));
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    await pool.query(
      "insert into organizations (id, name, slug, owner_id) values ($1, 'Spanish in 90 Days', $1, $2)",
      [org, owner],
    );
    for (const [name, orgUserId] of Object.entries(people)) {
      const user = genId("user");
      await pool.query("insert into users (id, email, first_name) values ($1, $2, $3)", [
        user,
        `${user}@test`,
        name[0]!.toUpperCase() + name.slice(1),
      ]);
      await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
        org,
        orgUserId,
        user,
      ]);
    }
    const [grammar, g1, g2, g3, g4, gDraft] = await course("Grammar", 4, 1);
    const [speaking, s1] = await course("Speaking", 2);
    const [empty] = await course("Coming soon", 0);
    const [revoked, r1] = await course("Old course", 1);
    const bundle = genId("bundle");
    await pool.query("insert into bundles (org_id, id, name) values ($1, $2, 'Starter pack')", [
      org,
      bundle,
    ]);
    await pool.query(
      "insert into bundle_items (org_id, bundle_id, content_id) values ($1, $2, $3)",
      [org, bundle, speaking],
    );

    await grant(people.sarah, { contentId: grammar });
    await grant(people.sarah, { bundleId: bundle });
    await progress(people.sarah, g1!, true, "2026-05-01T09:00:00Z");
    await progress(people.sarah, g2!, true, "2026-05-02T09:00:00Z");
    await progress(people.sarah, g3!, true, "2026-05-03T09:00:00Z");
    await progress(people.sarah, g4!, false, "2026-05-04T09:00:00Z");
    await progress(people.sarah, gDraft!, true, "2026-05-04T08:00:00Z");
    await progress(people.sarah, s1!, true, "2026-05-05T09:00:00Z");

    await grant(people.james, { contentId: grammar });
    await grant(people.james, { contentId: empty });
    await grant(people.james, { contentId: revoked }, "revoked");
    await progress(people.james, g1!, true, "2026-04-01T09:00:00Z");
    await progress(people.james, r1!, true, "2026-04-02T09:00:00Z");

    await grant(people.emma, { contentId: speaking });
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("averages each student's progress over the courses they can open", async () => {
    const rows = await list();
    const byId = Object.fromEntries(rows.map((row) => [row.id, row.avgProgress]));
    expect(byId[people.sarah]).toBe(63);
    expect(byId[people.james]).toBe(13);
    expect(byId[people.emma]).toBe(0);
    expect(byId[people.tom]).toBe(0);
  });

  it("matches the average on the student's own analytics", async () => {
    for (const id of Object.values(people)) {
      const [student, analytics] = await Promise.all([
        admin.getStudent(org, id),
        admin.studentAnalytics(org, id),
      ]);
      expect(student?.avgProgress).toBe(analytics?.avgProgress);
    }
  });

  it("sorts by average progress", async () => {
    expect((await list("-avgProgress")).slice(0, 2).map((row) => row.id)).toEqual([
      people.sarah,
      people.james,
    ]);
    expect((await list("avgProgress")).slice(-2).map((row) => row.id)).toEqual([
      people.james,
      people.sarah,
    ]);
  });

  it("puts students who were never active after the active ones, in either direction", async () => {
    const never = [people.emma, people.tom].sort();
    const newest = await list("-lastActivityAt");
    expect(newest.slice(0, 2).map((row) => row.id)).toEqual([people.sarah, people.james]);
    expect(
      newest
        .slice(2)
        .map((row) => row.id)
        .sort(),
    ).toEqual(never);
    const oldest = await list("lastActivityAt");
    expect(oldest.slice(0, 2).map((row) => row.id)).toEqual([people.james, people.sarah]);
    expect(oldest.slice(2).map((row) => row.lastActivityAt)).toEqual([null, null]);
  });
});

describe.skipIf(!url)("students named through organizations on Postgres", () => {
  let pool: pg.Pool;
  let admin: AdminReportServiceImpl;
  let system: Actor;
  const org = genId("organization");
  const elsewhere = genId("organization");
  const run = genId("user").slice(-8).toLowerCase();
  const emailOf = (name: string) => `${name}.${run}@example.com`;
  const people = {
    sarah: genId("orgUser"),
    james: genId("orgUser"),
    emma: genId("orgUser"),
    isla: genId("orgUser"),
    noah: genId("orgUser"),
    ruby: genId("orgUser"),
  };
  let owner: string;

  async function person(
    orgUserId: string,
    name: string,
    names: [string | null, string | null],
    status: "active" | "invited" = "active",
  ): Promise<string> {
    const userId = genId("user");
    await pool.query(
      "insert into users (id, external_id, email, first_name, last_name) values ($1, $2, $3, $4, $5)",
      [userId, `ba_${userId}`, emailOf(name), names[0], names[1]],
    );
    await pool.query(
      "insert into org_users (org_id, id, user_id, status) values ($1, $2, $3, $4)",
      [org, orgUserId, userId, status],
    );
    return userId;
  }

  async function invite(email: string, role: string): Promise<void> {
    await pool.query(
      "insert into invites (org_id, id, email, role, status, invited_by) values ($1, $2, $3, $4, 'pending', $5)",
      [org, genId("invite"), email, role, owner],
    );
  }

  const names = (rows: { firstName: string | null; email: string | null }[]) =>
    rows.map((row) => row.firstName ?? row.email);

  async function list(query: {
    search?: string;
    sort?: StudentSort;
    page?: number;
    pageSize?: number;
  }) {
    return admin.listStudents({ page: 1, pageSize: 20, ...query }, system);
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    const reports = adminReportsOn(drizzle(pool));
    admin = reports.admin;
    system = reports.organizations.systemActor(org);
    owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    for (const [id, name] of [
      [org, "Pottery School"],
      [elsewhere, "Glass School"],
    ] as const) {
      await pool.query(
        "insert into organizations (id, name, slug, owner_id) values ($1, $2, $1, $3)",
        [id, name, owner],
      );
    }
    await person(people.sarah, "sarah", ["Sarah", "Lee"]);
    await person(people.james, "james", ["James", "Park"]);
    await person(people.emma, "emma", ["Emma", "Stone"]);
    const isla = await person(people.isla, "isla", ["Isla", "Moore"], "invited");
    await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
      elsewhere,
      genId("orgUser"),
      isla,
    ]);
    await invite(emailOf("isla").toUpperCase(), "member");
    await person(people.noah, "noah", ["Noah", "Hill"], "invited");
    await invite(emailOf("noah"), "instructor");
    await person(people.ruby, "ruby", ["Ruby", "Fox"], "invited");
    await invite(emailOf("ruby"), "member");
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("shows an invited student only the email on the organization's own invite", async () => {
    const isla = await admin.getStudent(people.isla, system);
    expect(isla).toMatchObject({
      status: "invited",
      firstName: null,
      lastName: null,
      email: emailOf("isla").toUpperCase(),
      image: null,
    });
  });

  it("lists the people named first in name order and invited students after, leaving out who was invited to the team", async () => {
    const page = await list({});
    expect(names(page.rows)).toEqual([
      "Emma",
      "James",
      "Sarah",
      emailOf("isla").toUpperCase(),
      emailOf("ruby"),
    ]);
    expect(page.total).toBe(5);
    expect(page.rows.map((row) => row.id)).not.toContain(people.noah);
  });

  it("matches an invited student by the invite email, never by a name", async () => {
    expect(names((await list({ search: "isla" })).rows)).toEqual([emailOf("isla").toUpperCase()]);
    expect((await list({ search: "Moore" })).total).toBe(0);
    expect(names((await list({ search: "stone" })).rows)).toEqual(["Emma"]);
    expect(names((await list({ search: `.${run}@` })).rows)).toHaveLength(5);
  });

  it("pages the same rows in the same order one at a time as all at once, by either name", async () => {
    for (const sort of ["name", "-name", "email", "-email"] as const) {
      const all = await list({ sort });
      const single = [];
      for (let page = 1; page <= all.total; page++) {
        single.push(...(await list({ sort, page, pageSize: 1 })).rows);
      }
      expect(
        single.map((row) => row.id),
        sort,
      ).toEqual(all.rows.map((row) => row.id));
    }
    expect(names((await list({ sort: "-name" })).rows).slice(0, 3)).toEqual([
      "Sarah",
      "James",
      "Emma",
    ]);
    const descending = names((await list({ sort: "-name" })).rows);
    expect(descending.slice(3).sort()).toEqual(
      [emailOf("isla").toUpperCase(), emailOf("ruby")].sort(),
    );
  });

  it("shows the live profile once the invited person accepts, and only to that organization", async () => {
    await pool.query("update org_users set status = 'active' where org_id = $1 and id = $2", [
      org,
      people.isla,
    ]);
    try {
      await expect(admin.getStudent(people.isla, system)).resolves.toMatchObject({
        firstName: "Isla",
        lastName: "Moore",
        email: emailOf("isla"),
      });
      expect(names((await list({ search: "Moore" })).rows)).toEqual(["Isla"]);
      const other = adminReportsOn(drizzle(pool));
      await expect(
        other.admin.getStudent(people.isla, other.organizations.systemActor(elsewhere)),
      ).rejects.toThrow("Student");
    } finally {
      await pool.query("update org_users set status = 'invited' where org_id = $1 and id = $2", [
        org,
        people.isla,
      ]);
    }
  });
});

describe.skipIf(!url)("students with many invited and one team invite on Postgres", () => {
  let pool: pg.Pool;
  let admin: AdminReportServiceImpl;
  let system: Actor;
  const statements: { text: string; values: unknown[] }[] = [];
  const org = genId("organization");
  const run = genId("user").slice(-8).toLowerCase();
  const invitedStudents = Array.from({ length: 300 }, (_, i) => `student${i}.${run}@example.com`);
  const tutorEmail = `tutor.${run}@example.com`;
  const tutor = genId("orgUser");

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    await pool.query(
      "insert into organizations (id, name, slug, owner_id) values ($1, 'Pottery School', $1, $2)",
      [org, owner],
    );
    const rows = [
      ...invitedStudents.map((email) => ({
        email,
        inviteEmail: email,
        orgUserId: genId("orgUser"),
        role: "member",
      })),
      {
        email: tutorEmail,
        inviteEmail: tutorEmail.toUpperCase(),
        orgUserId: tutor,
        role: "instructor",
      },
    ];
    for (const row of rows) {
      const userId = genId("user");
      await pool.query("insert into users (id, email) values ($1, $2)", [userId, row.email]);
      await pool.query(
        "insert into org_users (org_id, id, user_id, status) values ($1, $2, $3, 'invited')",
        [org, row.orgUserId, userId],
      );
      await pool.query(
        "insert into invites (org_id, id, email, role, status, invited_by) values ($1, $2, $3, $4, 'pending', $5)",
        [org, genId("invite"), row.inviteEmail, row.role, owner],
      );
    }
    const recorded = Object.assign(Object.create(pool) as pg.Pool, {
      query: (...args: unknown[]) => {
        const [first, second] = args as [
          string | { text: string; values?: unknown[] },
          unknown[] | undefined,
        ];
        statements.push(
          typeof first === "string"
            ? { text: first, values: second ?? [] }
            : { text: first.text, values: first.values ?? second ?? [] },
        );
        return (pool.query as (...a: unknown[]) => unknown)(...args);
      },
    });
    const reports = adminReportsOn(drizzle(recorded));
    admin = reports.admin;
    system = reports.organizations.systemActor(org);
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("reads identity only for the team invite's email and leaves that person out", async () => {
    statements.length = 0;
    const page = await admin.listStudents({ page: 1, pageSize: 20, sort: "-avgProgress" }, system);

    expect(page.total).toBe(300);
    expect(page.rows.map((row) => row.id)).not.toContain(tutor);
    const identityReads = statements.filter((statement) => /from "users"/.test(statement.text));
    const valuesRead = JSON.stringify(identityReads.map((statement) => statement.values));
    expect(valuesRead).toContain(tutorEmail);
    expect(invitedStudents.filter((email) => valuesRead.includes(email))).toEqual([]);
    const largest = Math.max(
      ...identityReads.map(
        (statement) =>
          statement.values.flatMap((value) => (Array.isArray(value) ? value : [value])).length,
      ),
    );
    expect(largest).toBeLessThanOrEqual(20);
    expect(
      identityReads.filter((statement) => /lower\("users"\."email"\)/.test(statement.text)),
    ).toHaveLength(1);
  });
});
