import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { genId } from "@headless-lms/core/shared/id";
import { ProgressServiceImpl, type CourseReader } from "@headless-lms/core/progress";
import { actorWith } from "@headless-lms/core/organizations";
import type { Activity, Module } from "@headless-lms/core/content";
import { migrationsFolder, runMigrations } from "../migrate.js";
import { DrizzleUnitOfWork } from "../unit-of-work.js";
import { DrizzleOutboxAppender } from "./outbox.js";
import { DrizzleProgressRepository } from "./progress.js";

const url = process.env.TEST_DATABASE_URL;

type CourseRow = {
  id: string;
  completed_activities: number | null;
  last_activity_at: Date | null;
  started_at: Date;
  completed_at: Date | null;
  updated_at: Date;
};

async function seedOrg(pool: pg.Pool, org: string, people: string[]): Promise<void> {
  const owner = genId("user");
  await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
  await pool.query(
    "insert into organizations (id, name, slug, owner_id) values ($1, 'Sourdough School', $1, $2)",
    [org, owner],
  );
  for (const orgUserId of people) {
    const user = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@test`]);
    await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
      org,
      orgUserId,
      user,
    ]);
  }
}

describe.skipIf(!url)("course progress record on Postgres", () => {
  let pool: pg.Pool;
  let progress: ProgressServiceImpl;
  let repo: DrizzleProgressRepository;
  const org = genId("organization");
  const course = genId("course");
  const sarah = genId("orgUser");
  const james = genId("orgUser");
  const emma = genId("orgUser");
  const tom = genId("orgUser");
  const lucy = genId("orgUser");
  const [m1, m2] = [genId("module"), genId("module")];
  const [a1, a2, a3] = [genId("activity"), genId("activity"), genId("activity")];
  const at = new Date("2026-01-01T00:00:00Z");
  const modules: Module[] = [m1, m2].map((id, seq) => ({
    orgId: org,
    id,
    courseId: course,
    title: `Module ${seq + 1}`,
    seq,
    createdAt: at,
    updatedAt: at,
  }));
  const activities: Activity[] = [
    { id: a1, moduleId: m1, seq: 0, settings: {} },
    { id: a2, moduleId: m1, seq: 1, settings: { published: false } },
    { id: a3, moduleId: m2, seq: 0, settings: {} },
  ].map((a) => ({
    ...a,
    orgId: org,
    courseId: course,
    settings: a.settings as Activity["settings"],
    createdAt: at,
    updatedAt: at,
  }));
  const content = {
    getActivity: async (id: string) => activities.find((a) => a.id === id) ?? null,
    findCourse: async (id: string) => (id === course ? { id, status: "published" } : null),
    listCourseModules: async () => modules,
    listCourseActivities: async () => activities,
  } as unknown as CourseReader;
  const learner = (id: string) => actorWith({ id, orgId: org });
  const complete = (orgUserId: string, activityId: string) =>
    progress.report({ activityId, reports: [{ completed: true }] }, learner(orgUserId));

  async function courseRecords(orgUserId: string): Promise<CourseRow[]> {
    const result = await pool.query<CourseRow>(
      `select id, completed_activities, last_activity_at, started_at, completed_at, updated_at
       from progress_records
       where org_id = $1 and org_user_id = $2 and target_type = 'course' and target_id = $3`,
      [org, orgUserId, course],
    );
    return result.rows;
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url, max: 6 });
    const db = drizzle(pool);
    repo = new DrizzleProgressRepository(db);
    progress = new ProgressServiceImpl({
      repo,
      content,
      access: { hasAccess: async () => true },
      system: { systemActor: (orgId) => actorWith({ id: "system", orgId, owner: true }) },
      uow: new DrizzleUnitOfWork(db, (tx) => ({
        progress: new DrizzleProgressRepository(tx),
        outbox: new DrizzleOutboxAppender(tx),
      })),
    });
    await seedOrg(pool, org, [sarah, james, emma, tom, lucy]);
  });

  afterAll(async () => {
    await pool.end();
  });

  it("is created on the first lesson touched", async () => {
    await progress.report({ activityId: a1, reports: [] }, learner(sarah));
    const [record, ...others] = await courseRecords(sarah);
    expect(others).toHaveLength(0);
    expect(record).toMatchObject({ completed_activities: 0, completed_at: null });
    expect(record?.last_activity_at).toBeInstanceOf(Date);
  });

  it("counts published lessons completed and completes the same record", async () => {
    await complete(sarah, a1);
    const [first] = await courseRecords(sarah);
    expect(first).toMatchObject({ completed_activities: 1, completed_at: null });
    await complete(sarah, a3);
    const [record, ...others] = await courseRecords(sarah);
    expect(others).toHaveLength(0);
    expect(record?.id).toBe(first?.id);
    expect(record?.completed_activities).toBe(2);
    expect(record?.completed_at).toBeInstanceOf(Date);
    expect(record!.last_activity_at!.getTime()).toBeGreaterThanOrEqual(
      first!.last_activity_at!.getTime(),
    );
  });

  it("keeps one correct record when two first touches race", async () => {
    await Promise.all([complete(james, a1), complete(james, a3)]);
    const records = await courseRecords(james);
    expect(records).toHaveLength(1);
    expect(records[0]?.completed_activities).toBe(2);
    expect(records[0]?.completed_at).toBeInstanceOf(Date);
  });

  it("recounts the completers of a changed lesson without touching updated_at", async () => {
    await complete(emma, a3);
    const [before] = await courseRecords(sarah);
    expect(await repo.recountCompletedActivities(org, course, [a3], a1)).toBe(2);
    const [sarahAfter] = await courseRecords(sarah);
    const [jamesAfter] = await courseRecords(james);
    const [emmaAfter] = await courseRecords(emma);
    expect(sarahAfter?.completed_activities).toBe(1);
    expect(jamesAfter?.completed_activities).toBe(1);
    expect(emmaAfter?.completed_activities).toBe(1);
    expect(sarahAfter?.updated_at).toEqual(before?.updated_at);
    expect(await repo.recountCompletedActivities(org, course, [a3], a1)).toBe(0);
    expect(await repo.recountCompletedActivities(org, course, [a1, a3])).toBe(2);
    const [restored] = await courseRecords(sarah);
    expect(restored?.completed_activities).toBe(2);
  });

  it("recounts through the service against the published lessons", async () => {
    await pool.query(
      `update progress_records set completed_activities = 7
       where org_id = $1 and org_user_id = $2 and target_type = 'course'`,
      [org, emma],
    );
    await progress.recountCourse(org, course);
    const [record] = await courseRecords(emma);
    expect(record?.completed_activities).toBe(1);
  });

  it("sorts learners by lessons completed and last activity from the record", async () => {
    await progress.report({ activityId: a1, reports: [] }, learner(tom));
    const learners = [sarah, james, emma, tom, lucy];
    const order = async (by: string) =>
      (
        await pool.query<{ id: string }>(
          `select ou.id from org_users ou
           left join progress_records cr
             on cr.org_id = ou.org_id and cr.org_user_id = ou.id
             and cr.target_type = 'course' and cr.target_id = $2
           where ou.org_id = $1 and ou.id = any($3::text[])
           order by ${by}`,
          [org, course, learners],
        )
      ).rows.map((row) => row.id);
    const byIdDesc = [...learners].sort().reverse();
    const pair = (ids: string[], set: string[]) => ids.filter((id) => set.includes(id));
    expect(await order("coalesce(cr.completed_activities, 0) desc, ou.id desc")).toEqual([
      ...pair(byIdDesc, [sarah, james]),
      emma,
      ...pair(byIdDesc, [tom, lucy]),
    ]);
    const lastActivityAsc = await order("cr.last_activity_at asc nulls last, ou.id asc");
    const lastActivityDesc = await order("cr.last_activity_at desc nulls last, ou.id desc");
    expect(lastActivityAsc.at(-1)).toBe(lucy);
    expect(lastActivityDesc.at(-1)).toBe(lucy);
    expect(lastActivityDesc[0]).toBe(tom);
  });
});

describe.skipIf(!url)("course progress record backfill", () => {
  const database = `progress_backfill_${genId("event")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")}`;
  const folder = mkdtempSync(join(tmpdir(), "progress-backfill-"));
  let admin: pg.Client;
  let pool: pg.Pool;
  let target: string;
  const org = genId("organization");
  const course = genId("course");
  const other = genId("course");
  const module = genId("module");
  const otherModule = genId("module");
  const [a1, a2, draft, gone] = [
    genId("activity"),
    genId("activity"),
    genId("activity"),
    genId("activity"),
  ];
  const elsewhere = genId("activity");
  const sarah = genId("orgUser");
  const james = genId("orgUser");
  const emma = genId("orgUser");
  const tom = genId("orgUser");
  const finished = genId("progress");
  const orphaned = genId("progress");

  async function record(
    orgUserId: string,
    targetType: "activity" | "course",
    targetId: string,
    times: { started: string; updated: string; completed?: string },
    id: string = genId("progress"),
  ): Promise<void> {
    await pool.query(
      `insert into progress_records
         (org_id, id, org_user_id, target_type, target_id, started_at, completed_at, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $6, $8)`,
      [
        org,
        id,
        orgUserId,
        targetType,
        targetId,
        times.started,
        times.completed ?? null,
        times.updated,
      ],
    );
  }

  async function courseRecord(orgUserId: string, courseId: string) {
    const result = await pool.query<CourseRow & { created_at: Date }>(
      `select id, completed_activities, last_activity_at, started_at, completed_at, created_at, updated_at
       from progress_records
       where org_id = $1 and org_user_id = $2 and target_type = 'course' and target_id = $3`,
      [org, orgUserId, courseId],
    );
    return result.rows;
  }

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: url });
    await admin.connect();
    await admin.query(`create database "${database}"`);
    const address = new URL(url!);
    address.pathname = `/${database}`;
    target = address.toString();
    cpSync(migrationsFolder(), folder, { recursive: true });
    const journalPath = join(folder, "meta", "_journal.json");
    const journal = JSON.parse(readFileSync(journalPath, "utf8")) as {
      entries: { idx: number; tag: string }[];
    };
    const at = journal.entries.findIndex((e) => e.tag === "0027_course_progress_record");
    for (const entry of journal.entries.slice(at)) {
      rmSync(join(folder, `${entry.tag}.sql`));
    }
    journal.entries = journal.entries.slice(0, at);
    writeFileSync(journalPath, JSON.stringify(journal));
    pool = new pg.Pool({ connectionString: target, max: 2 });
    await migrate(drizzle(pool), { migrationsFolder: folder });

    await seedOrg(pool, org, [sarah, james, emma, tom]);
    for (const [id, moduleId] of [
      [course, module],
      [other, otherModule],
    ] as const) {
      await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'course')", [
        org,
        id,
      ]);
      await pool.query(
        "insert into courses (org_id, id, title, slug, status) values ($1, $2, $2, $2, 'published')",
        [org, id],
      );
      await pool.query(
        "insert into modules (org_id, id, course_id, title, seq) values ($1, $2, $3, 'Module', 0)",
        [org, moduleId, id],
      );
    }
    const lessons: [string, string, string, number, object][] = [
      [a1, module, course, 0, {}],
      [a2, module, course, 1, { published: true }],
      [draft, module, course, 2, { published: false }],
      [elsewhere, otherModule, other, 0, {}],
    ];
    for (const [id, moduleId, courseId, seq, settings] of lessons) {
      await pool.query(
        `insert into activities (org_id, id, module_id, course_id, seq, settings)
         values ($1, $2, $3, $4, $5, $6)`,
        [org, id, moduleId, courseId, seq, JSON.stringify(settings)],
      );
    }

    await record(sarah, "activity", a1, {
      started: "2026-03-01T09:00:00Z",
      updated: "2026-03-01T09:30:00Z",
      completed: "2026-03-01T09:30:00Z",
    });
    await record(sarah, "activity", a2, {
      started: "2026-03-02T09:00:00Z",
      updated: "2026-03-04T10:00:00Z",
    });
    await record(sarah, "activity", draft, {
      started: "2026-03-03T09:00:00Z",
      updated: "2026-03-03T09:10:00Z",
      completed: "2026-03-03T09:10:00Z",
    });
    await record(sarah, "activity", gone, {
      started: "2026-02-01T09:00:00Z",
      updated: "2026-03-09T09:00:00Z",
      completed: "2026-03-09T09:00:00Z",
    });
    await record(sarah, "activity", elsewhere, {
      started: "2026-04-01T09:00:00Z",
      updated: "2026-04-01T09:05:00Z",
      completed: "2026-04-01T09:05:00Z",
    });

    await record(james, "activity", a1, {
      started: "2026-03-01T09:00:00Z",
      updated: "2026-03-01T10:00:00Z",
      completed: "2026-03-01T10:00:00Z",
    });
    await record(james, "activity", a2, {
      started: "2026-03-01T11:00:00Z",
      updated: "2026-03-05T08:00:00Z",
      completed: "2026-03-01T12:00:00Z",
    });
    await record(
      james,
      "course",
      course,
      {
        started: "2026-03-01T12:00:00Z",
        updated: "2026-03-01T12:00:00Z",
        completed: "2026-03-01T12:00:00Z",
      },
      finished,
    );

    await record(
      emma,
      "course",
      other,
      {
        started: "2026-01-10T12:00:00Z",
        updated: "2026-01-10T12:00:00Z",
        completed: "2026-01-10T12:00:00Z",
      },
      orphaned,
    );

    await runMigrations(target);
  });

  afterAll(async () => {
    await pool.end();
    await admin.query(`drop database if exists "${database}" with (force)`);
    await admin.end();
    rmSync(folder, { recursive: true, force: true });
  });

  it("creates the course record of a learner who touched lessons", async () => {
    const [record, ...others] = await courseRecord(sarah, course);
    expect(others).toHaveLength(0);
    expect(record).toMatchObject({
      completed_activities: 1,
      completed_at: null,
      started_at: new Date("2026-03-01T09:00:00Z"),
      created_at: new Date("2026-03-01T09:00:00Z"),
      last_activity_at: new Date("2026-03-04T10:00:00Z"),
      updated_at: new Date("2026-03-04T10:00:00Z"),
    });
    const [elsewhereRecord] = await courseRecord(sarah, other);
    expect(elsewhereRecord).toMatchObject({
      completed_activities: 1,
      last_activity_at: new Date("2026-04-01T09:05:00Z"),
    });
  });

  it("fills an existing course record and keeps its completion", async () => {
    const [record, ...others] = await courseRecord(james, course);
    expect(others).toHaveLength(0);
    expect(record).toMatchObject({
      id: finished,
      completed_activities: 2,
      completed_at: new Date("2026-03-01T12:00:00Z"),
      last_activity_at: new Date("2026-03-05T08:00:00Z"),
    });
  });

  it("gives a course record with no lesson records left zero and its own last touch", async () => {
    const [record] = await courseRecord(emma, other);
    expect(record).toMatchObject({
      id: orphaned,
      completed_activities: 0,
      last_activity_at: new Date("2026-01-10T12:00:00Z"),
    });
  });

  it("creates nothing for a learner with no progress", async () => {
    expect(await courseRecord(tom, course)).toHaveLength(0);
  });

  it("leaves lesson records as they were", async () => {
    const result = await pool.query(
      `select count(*)::int as n from progress_records
       where org_id = $1 and target_type = 'activity'
         and (completed_activities is not null or last_activity_at is not null)`,
      [org],
    );
    expect(result.rows[0].n).toBe(0);
  });
});
