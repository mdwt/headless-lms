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

describe.skipIf(!url)("course progress record under concurrent lesson changes", () => {
  let pool: pg.Pool;
  let progress: ProgressServiceImpl;
  const org = genId("organization");
  const course = genId("course");
  const module = genId("module");
  const lessons = [genId("activity"), genId("activity"), genId("activity")];
  const learners = [genId("orgUser"), genId("orgUser"), genId("orgUser"), genId("orgUser")];
  const at = new Date("2026-01-01T00:00:00Z");
  const published = new Map(lessons.map((id) => [id, true]));
  let hold: { reached: () => void; release: Promise<void> } | null = null;
  const structure = (): Activity[] =>
    lessons.map((id, seq) => ({
      orgId: org,
      id,
      moduleId: module,
      courseId: course,
      seq,
      settings: { published: published.get(id) } as Activity["settings"],
      createdAt: at,
      updatedAt: at,
    }));
  const content = {
    getActivity: async (id: string) => structure().find((a) => a.id === id) ?? null,
    findCourse: async (id: string) => (id === course ? { id, status: "published" } : null),
    listCourseModules: async () => [
      {
        orgId: org,
        id: module,
        courseId: course,
        title: "Module",
        seq: 0,
        createdAt: at,
        updatedAt: at,
      },
    ],
    listCourseActivities: async () => {
      const seen = structure();
      const gate = hold;
      if (gate) {
        hold = null;
        gate.reached();
        await gate.release;
      }
      return seen;
    },
  } as unknown as CourseReader;
  const complete = (orgUserId: string, activityId: string) =>
    progress.report(
      { activityId, reports: [{ completed: true }] },
      actorWith({ id: orgUserId, orgId: org }),
    );
  const setPublished = (id: string, value: boolean) => {
    published.set(id, value);
    return progress.recountCourse(org, course, id);
  };

  async function counts(): Promise<Map<string, number | null>> {
    const result = await pool.query<{ org_user_id: string; completed_activities: number | null }>(
      `select org_user_id, completed_activities from progress_records
       where org_id = $1 and target_type = 'course' and target_id = $2`,
      [org, course],
    );
    return new Map(result.rows.map((row) => [row.org_user_id, row.completed_activities]));
  }

  async function expected(): Promise<Map<string, number>> {
    const result = await pool.query<{ org_user_id: string; target_id: string }>(
      `select org_user_id, target_id from progress_records
       where org_id = $1 and target_type = 'activity' and completed_at is not null`,
      [org],
    );
    const out = new Map<string, number>();
    for (const row of result.rows) {
      const done = published.get(row.target_id) ? 1 : 0;
      out.set(row.org_user_id, (out.get(row.org_user_id) ?? 0) + done);
    }
    return out;
  }

  function holdNextRead() {
    let reached!: () => void;
    let release!: () => void;
    const arrived = new Promise<void>((resolve) => (reached = resolve));
    const released = new Promise<void>((resolve) => (release = resolve));
    hold = { reached, release: released };
    return { arrived, release };
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url, max: 8 });
    const db = drizzle(pool);
    progress = new ProgressServiceImpl({
      repo: new DrizzleProgressRepository(db),
      content,
      access: { hasAccess: async () => true },
      system: { systemActor: (orgId) => actorWith({ id: "system", orgId, owner: true }) },
      uow: new DrizzleUnitOfWork(db, (tx) => ({
        progress: new DrizzleProgressRepository(tx),
        outbox: new DrizzleOutboxAppender(tx),
      })),
    });
    await seedOrg(pool, org, learners);
  });

  afterAll(async () => {
    await pool.end();
  });

  it("recounts after a lesson completion that read the lessons before they were unpublished", async () => {
    const [sarah] = learners;
    await complete(sarah!, lessons[0]!);
    const gate = holdNextRead();
    const completing = complete(sarah!, lessons[1]!);
    await gate.arrived;
    let recounted = false;
    const recount = setPublished(lessons[0]!, false).then(() => {
      recounted = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(recounted).toBe(false);
    gate.release();
    await Promise.all([completing, recount]);
    expect((await counts()).get(sarah!)).toBe(1);
    await setPublished(lessons[0]!, true);
    expect((await counts()).get(sarah!)).toBe(2);
  });

  it("keeps a lesson completed during a recount in the count", async () => {
    const [, james] = learners;
    await complete(james!, lessons[0]!);
    const gate = holdNextRead();
    const recount = setPublished(lessons[2]!, true);
    await gate.arrived;
    let completed = false;
    const completing = complete(james!, lessons[1]!).then(() => {
      completed = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(completed).toBe(false);
    gate.release();
    await Promise.all([recount, completing]);
    expect((await counts()).get(james!)).toBe(2);
  });

  it("ends on the right count for every learner when completions and lesson changes interleave", async () => {
    const work: Promise<unknown>[] = [];
    for (let round = 0; round < 4; round += 1) {
      for (const learner of learners) {
        for (const lesson of lessons) {
          work.push(complete(learner, lesson).catch(() => undefined));
        }
      }
      work.push(setPublished(lessons[round % lessons.length]!, round % 2 === 1));
    }
    await Promise.all(work);
    const stored = await counts();
    const truth = await expected();
    for (const learner of learners) {
      expect(stored.get(learner)).toBe(truth.get(learner) ?? 0);
    }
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
  const oddlyMarked = [genId("activity"), genId("activity"), genId("activity"), genId("activity")];
  const sarah = genId("orgUser");
  const james = genId("orgUser");
  const emma = genId("orgUser");
  const tom = genId("orgUser");
  const lucy = genId("orgUser");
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

    await seedOrg(pool, org, [sarah, james, emma, tom, lucy]);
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
      [oddlyMarked[0]!, otherModule, other, 1, { published: "no" }],
      [oddlyMarked[1]!, otherModule, other, 2, { published: 0 }],
      [oddlyMarked[2]!, otherModule, other, 3, { published: "false" }],
      [oddlyMarked[3]!, otherModule, other, 4, { published: null }],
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

    for (const id of [...oddlyMarked, elsewhere]) {
      await record(lucy, "activity", id, {
        started: "2026-05-01T09:00:00Z",
        updated: "2026-05-01T09:30:00Z",
        completed: "2026-05-01T09:30:00Z",
      });
    }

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

  it("counts a lesson as published unless its settings mark it published: false", async () => {
    const [record] = await courseRecord(lucy, other);
    expect(record?.completed_activities).toBe(5);
  });

  it("creates nothing for a learner with no progress", async () => {
    expect(await courseRecord(tom, course)).toHaveLength(0);
  });

  it("keeps one index on a product's grants, the one with status and expiry", async () => {
    const result = await pool.query<{ indexname: string }>(
      `select indexname from pg_indexes
       where tablename = 'entitlements' and indexname like 'entitlements_content%'
       order by indexname`,
    );
    expect(result.rows.map((row) => row.indexname)).toEqual(["entitlements_content_status_idx"]);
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
