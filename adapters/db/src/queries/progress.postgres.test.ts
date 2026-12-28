import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { createFileUrls, fakeAssetLinks } from "@headless-lms/core/assets";
import type { ReadScope } from "@headless-lms/core/content";
import { orgRoleSet } from "@headless-lms/core/organizations";
import type { OwnProgressScope } from "@headless-lms/core/progress";
import {
  courseAnalyticsSchema,
  courseProgressSchema,
  memberProgressSummarySchema,
  personProgressSchema,
} from "@headless-lms/core/schemas";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import { genId } from "@headless-lms/core/shared/id";
import { noopLogger } from "@headless-lms/core/shared/logger";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type { ListCoursesQuery } from "@headless-lms/core/types";
import { runMigrations } from "../migrate.js";
import { DrizzleContentQueries } from "./content.js";
import { DrizzleProgressQueries } from "./progress.js";
import { activityIsPublished, courseProgressPercent } from "./progress/sql.js";
import { categoryLists } from "./testing.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("progress queries on Postgres", () => {
  let pool: pg.Pool;
  let db: NodePgDatabase;
  let queries: DrizzleProgressQueries;
  const org = genId("organization");
  const elsewhere = genId("organization");
  const people = {
    sarah: genId("orgUser"),
    james: genId("orgUser"),
    emma: genId("orgUser"),
    tom: genId("orgUser"),
    lucy: genId("orgUser"),
    oliver: genId("orgUser"),
    isla: genId("orgUser"),
  };
  const outsider = genId("orgUser");
  const courses = {
    wheel: genId("course"),
    glaze: genId("course"),
    kiln: genId("course"),
    theirs: genId("course"),
  };
  const download = genId("download");
  const pass = genId("bundle");
  const modules = { intro: genId("module"), week: genId("module"), glaze: genId("module") };
  const lessons = {
    welcome: genId("activity"),
    centering: genId("activity"),
    pulling: genId("activity"),
    draft: genId("activity"),
    dipping: genId("activity"),
    brushing: genId("activity"),
    theirs: genId("activity"),
  };
  const staff: QueryScope = { orgId: org, viewerId: people.sarah };
  const own = (viewerId: string, readsCourse = false): OwnProgressScope => ({
    orgId: org,
    viewerId,
    readsCourse,
  });

  async function person(
    orgId: string,
    orgUserId: string,
    status: "active" | "invited" = "active",
  ): Promise<void> {
    const userId = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [userId, `${userId}@test`]);
    await pool.query(
      "insert into org_users (org_id, id, user_id, status) values ($1, $2, $3, $4)",
      [orgId, orgUserId, userId, status],
    );
  }

  async function course(
    orgId: string,
    id: string,
    title: string,
    status: "draft" | "published",
  ): Promise<void> {
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'course')", [
      orgId,
      id,
    ]);
    await pool.query(
      "insert into courses (org_id, id, title, slug, status) values ($1, $2, $3, $2, $4)",
      [orgId, id, title, status],
    );
  }

  async function module(
    orgId: string,
    id: string,
    courseId: string,
    title: string,
    seq: number,
  ): Promise<void> {
    await pool.query(
      "insert into modules (org_id, id, course_id, title, seq) values ($1, $2, $3, $4, $5)",
      [orgId, id, courseId, title, seq],
    );
  }

  async function lesson(
    orgId: string,
    id: string,
    moduleId: string,
    courseId: string,
    seq: number,
    settings: Record<string, unknown> | null,
  ): Promise<void> {
    await pool.query(
      "insert into activities (org_id, id, module_id, course_id, seq, settings) values ($1, $2, $3, $4, $5, $6)",
      [orgId, id, moduleId, courseId, seq, settings === null ? null : JSON.stringify(settings)],
    );
  }

  async function grant(
    orgUserId: string,
    target: { contentId?: string; bundleId?: string },
    state: "active" | "expired" | "revoked" = "active",
    orgId = org,
  ): Promise<void> {
    await pool.query(
      `insert into entitlements (org_id, id, org_user_id, content_id, bundle_id, status, source, granted_at, expires_at, revoked_at)
       values ($1, $2, $3, $4, $5, $6, 'manual', '2020-03-01T09:00:00Z', $7, $8)`,
      [
        orgId,
        genId("entitlement"),
        orgUserId,
        target.contentId ?? null,
        target.bundleId ?? null,
        state === "revoked" ? "revoked" : "active",
        state === "expired" ? "2020-06-01T09:00:00Z" : null,
        state === "revoked" ? "2020-05-06T12:00:00Z" : null,
      ],
    );
  }

  async function record(
    orgUserId: string,
    target: ["activity" | "module" | "course", string],
    dates: { started: string; completed?: string; updated?: string },
    position: unknown = null,
    orgId = org,
  ): Promise<void> {
    await pool.query(
      `insert into progress_records (org_id, id, org_user_id, target_type, target_id, started_at, completed_at, updated_at, position)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        orgId,
        genId("progress"),
        orgUserId,
        target[0],
        target[1],
        dates.started,
        dates.completed ?? null,
        dates.updated ?? dates.completed ?? dates.started,
        position === null ? null : JSON.stringify(position),
      ],
    );
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    db = drizzle(pool);
    queries = new DrizzleProgressQueries(db);
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    for (const [id, name] of [
      [org, "Pottery School"],
      [elsewhere, "Glass School"],
    ] as const) {
      await pool.query(
        "insert into organizations (id, name, slug, created_by) values ($1, $2, $1, $3)",
        [id, name, owner],
      );
    }
    for (const id of Object.values(people)) {
      await person(org, id, id === people.isla ? "invited" : "active");
    }
    await person(elsewhere, outsider);

    await course(org, courses.wheel, "Wheel Throwing", "published");
    await course(org, courses.glaze, "Glazing", "draft");
    await course(org, courses.kiln, "Kiln Firing", "published");
    await course(elsewhere, courses.theirs, "Glass Blowing", "published");
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'download')", [
      org,
      download,
    ]);
    await pool.query(
      "insert into downloads (org_id, id, title, slug) values ($1, $2, 'Glaze Recipes', $2)",
      [org, download],
    );
    await pool.query("insert into bundles (org_id, id, name) values ($1, $2, 'Studio Pass')", [
      org,
      pass,
    ]);
    for (const contentId of [courses.wheel, courses.kiln, download]) {
      await pool.query(
        "insert into bundle_items (org_id, bundle_id, content_id) values ($1, $2, $3)",
        [org, pass, contentId],
      );
    }

    await module(org, modules.week, courses.wheel, "Week 1", 1);
    await module(org, modules.intro, courses.wheel, "Intro", 0);
    await module(org, modules.glaze, courses.glaze, "Glazes", 0);
    await lesson(org, lessons.welcome, modules.intro, courses.wheel, 5, { title: "Welcome" });
    await lesson(org, lessons.centering, modules.week, courses.wheel, 1, {
      title: "Centering",
      published: true,
    });
    await lesson(org, lessons.pulling, modules.week, courses.wheel, 2, null);
    await lesson(org, lessons.draft, modules.week, courses.wheel, 3, {
      title: "Trimming",
      published: false,
    });
    await lesson(org, lessons.dipping, modules.glaze, courses.glaze, 1, { title: "Dipping" });
    await lesson(org, lessons.brushing, modules.glaze, courses.glaze, 2, { title: "Brushing" });
    const theirModule = genId("module");
    await module(elsewhere, theirModule, courses.theirs, "Furnace", 0);
    await lesson(elsewhere, lessons.theirs, theirModule, courses.theirs, 1, { title: "Gather" });

    await grant(people.james, { contentId: courses.wheel });
    await grant(people.james, { bundleId: pass });
    await grant(people.james, { contentId: courses.glaze });
    await grant(people.emma, { contentId: courses.wheel }, "expired");
    await grant(people.tom, { bundleId: pass });
    await grant(people.lucy, { contentId: courses.wheel });
    await grant(people.oliver, { contentId: courses.wheel }, "revoked");
    await grant(people.oliver, { contentId: courses.glaze });
    await grant(people.isla, { contentId: courses.kiln });
    await grant(outsider, { contentId: courses.theirs }, "active", elsewhere);

    await record(people.james, ["activity", lessons.welcome], {
      started: "2020-05-01T09:00:00Z",
      completed: "2020-05-02T09:00:00Z",
    });
    await record(
      people.james,
      ["activity", lessons.centering],
      { started: "2020-05-03T09:00:00Z", updated: "2020-05-04T09:00:00Z" },
      { self: { page: 3 }, ast_video: { seconds: 612 } },
    );
    await record(people.james, ["activity", lessons.draft], {
      started: "2020-04-01T09:00:00Z",
      completed: "2020-05-09T09:00:00Z",
    });
    await record(people.james, ["module", modules.intro], {
      started: "2020-05-02T09:00:00Z",
      completed: "2020-05-02T09:00:00Z",
    });
    await record(people.james, ["activity", lessons.dipping], {
      started: "2020-05-20T09:00:00Z",
      completed: "2020-05-21T09:00:00Z",
    });
    await record(people.james, ["activity", lessons.brushing], {
      started: "2020-05-22T09:00:00Z",
      completed: "2020-06-01T09:00:00Z",
    });
    await record(people.james, ["course", courses.glaze], {
      started: "2020-06-01T09:00:00Z",
      completed: "2020-06-01T09:00:00Z",
    });
    for (const [activity, day] of [
      [lessons.welcome, "10"],
      [lessons.centering, "11"],
      [lessons.pulling, "12"],
    ] as const) {
      await record(people.tom, ["activity", activity], {
        started: `2020-05-${day}T09:00:00Z`,
        completed: `2020-05-${day}T10:00:00Z`,
      });
    }
    await record(people.tom, ["course", courses.wheel], {
      started: "2020-05-12T10:00:00Z",
      completed: "2020-05-12T10:00:00Z",
    });
    await record(people.emma, ["activity", lessons.welcome], {
      started: "2020-04-10T09:00:00Z",
      completed: "2020-04-11T09:00:00Z",
    });
    await record(people.oliver, ["activity", lessons.centering], {
      started: "2020-04-12T09:00:00Z",
    });
    await record(
      outsider,
      ["activity", lessons.theirs],
      { started: "2020-05-01T09:00:00Z", completed: "2020-05-01T10:00:00Z" },
      null,
      elsewhere,
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  describe("the shared rules", () => {
    it("counts an activity toward progress unless its settings say it is not published", async () => {
      const result = await db.execute<{ id: string }>(sql`
        select a.id from activities a
        where a.org_id = ${org}
          and a.course_id = ${courses.wheel}
          and ${activityIsPublished(sql`a`)}
      `);

      expect(result.rows.map((row) => row.id).sort()).toEqual(
        [lessons.welcome, lessons.centering, lessons.pulling].sort(),
      );
    });

    it("reads published the way the core does: only a boolean false leaves an activity out", async () => {
      const cases: [unknown, boolean][] = [
        [null, true],
        [{}, true],
        [{ published: true }, true],
        [{ published: false }, false],
        [{ published: "false" }, true],
        [{ published: 0 }, true],
        [{ published: null }, true],
        [[], true],
      ];
      for (const [settings, counts] of cases) {
        const result = await db.execute<{ counts: boolean }>(sql`
          select ${activityIsPublished(sql`a`)} as counts
          from (select ${settings === null ? null : JSON.stringify(settings)}::jsonb as settings) a
        `);
        const core = (settings as { published?: unknown } | null)?.published !== false;

        expect(result.rows[0]?.counts, JSON.stringify(settings)).toBe(counts);
        expect(core).toBe(counts);
      }
    });

    it("rounds the percent, caps it at 100 and answers 0 when nothing counts", async () => {
      const percent = async (completed: number, total: number) => {
        const result = await db.execute<{ value: number }>(
          sql`select ${courseProgressPercent(sql`${completed}::int`, sql`${total}::int`)} as value`,
        );
        return result.rows[0]?.value;
      };

      expect(await percent(0, 0)).toBe(0);
      expect(await percent(0, 3)).toBe(0);
      expect(await percent(1, 3)).toBe(33);
      expect(await percent(2, 3)).toBe(67);
      expect(await percent(1, 8)).toBe(13);
      expect(await percent(3, 3)).toBe(100);
      expect(await percent(5, 3)).toBe(100);
    });
  });

  describe("getCourseProgress", () => {
    it("returns the caller's progress and every published activity in course order, as the schema says", async () => {
      const progress = await queries.getCourseProgress(courses.wheel, own(people.james));

      expect(courseProgressSchema.parse(progress)).toEqual(progress);
      expect(progress).toEqual({
        courseId: courses.wheel,
        totalActivities: 3,
        completedActivities: 1,
        progress: 33,
        startedAt: new Date("2020-05-01T09:00:00Z"),
        lastActivityAt: new Date("2020-05-04T09:00:00Z"),
        completedAt: null,
        activities: [
          {
            activityId: lessons.welcome,
            moduleId: modules.intro,
            status: "completed",
            startedAt: new Date("2020-05-01T09:00:00Z"),
            completedAt: new Date("2020-05-02T09:00:00Z"),
            position: null,
          },
          {
            activityId: lessons.centering,
            moduleId: modules.week,
            status: "in-progress",
            startedAt: new Date("2020-05-03T09:00:00Z"),
            completedAt: null,
            position: { self: { page: 3 }, ast_video: { seconds: 612 } },
          },
          {
            activityId: lessons.pulling,
            moduleId: modules.week,
            status: "not-started",
            startedAt: null,
            completedAt: null,
            position: null,
          },
        ],
      });
    });

    it("leaves an unpublished activity out of the list and the figures, whatever its record", async () => {
      const progress = await queries.getCourseProgress(courses.wheel, own(people.james));

      expect(progress.activities.map((activity) => activity.activityId)).not.toContain(
        lessons.draft,
      );
      expect(progress.startedAt).toEqual(new Date("2020-05-01T09:00:00Z"));
      expect(progress.lastActivityAt).toEqual(new Date("2020-05-04T09:00:00Z"));
    });

    it("shows a completed course through a bundle grant, with the date it was completed", async () => {
      const progress = await queries.getCourseProgress(courses.wheel, own(people.tom));

      expect(progress).toMatchObject({
        totalActivities: 3,
        completedActivities: 3,
        progress: 100,
        startedAt: new Date("2020-05-10T09:00:00Z"),
        lastActivityAt: new Date("2020-05-12T10:00:00Z"),
        completedAt: new Date("2020-05-12T10:00:00Z"),
      });
      expect(progress.activities.map((activity) => activity.status)).toEqual([
        "completed",
        "completed",
        "completed",
      ]);
    });

    it("reads the caller's own records only", async () => {
      const progress = await queries.getCourseProgress(courses.wheel, own(people.lucy));

      expect(progress).toMatchObject({
        totalActivities: 3,
        completedActivities: 0,
        progress: 0,
        startedAt: null,
        lastActivityAt: null,
        completedAt: null,
      });
      expect(progress.activities.map((activity) => activity.status)).toEqual([
        "not-started",
        "not-started",
        "not-started",
      ]);
    });

    it("answers a course with no published activity with zeros", async () => {
      expect(await queries.getCourseProgress(courses.kiln, own(people.tom))).toEqual({
        courseId: courses.kiln,
        totalActivities: 0,
        completedActivities: 0,
        progress: 0,
        startedAt: null,
        lastActivityAt: null,
        completedAt: null,
        activities: [],
      });
    });

    it("hides the course from a caller with no active grant to it", async () => {
      for (const viewer of [people.sarah, people.emma, people.oliver]) {
        await expect(queries.getCourseProgress(courses.wheel, own(viewer))).rejects.toBeInstanceOf(
          NotFoundError,
        );
      }
    });

    it("hides an unpublished course from a caller who holds a grant to it", async () => {
      await expect(
        queries.getCourseProgress(courses.glaze, own(people.james)),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it("shows any course, an unpublished one included, to a caller who reads it", async () => {
      const unpublished = await queries.getCourseProgress(courses.glaze, own(people.james, true));
      const ungranted = await queries.getCourseProgress(courses.wheel, own(people.sarah, true));

      expect(unpublished).toMatchObject({
        totalActivities: 2,
        completedActivities: 2,
        progress: 100,
        completedAt: new Date("2020-06-01T09:00:00Z"),
      });
      expect(ungranted).toMatchObject({ totalActivities: 3, completedActivities: 0, progress: 0 });
      expect(ungranted.activities).toHaveLength(3);
    });

    it("answers not found for a course the organization does not have, even to a reader", async () => {
      for (const id of [genId("course"), courses.theirs, download]) {
        await expect(queries.getCourseProgress(id, own(people.james, true))).rejects.toBeInstanceOf(
          NotFoundError,
        );
      }
    });

    it("reads one organization only", async () => {
      const theirs = await queries.getCourseProgress(courses.theirs, {
        orgId: elsewhere,
        viewerId: outsider,
        readsCourse: false,
      });

      expect(theirs).toMatchObject({ totalActivities: 1, completedActivities: 1, progress: 100 });
      await expect(
        queries.getCourseProgress(courses.wheel, {
          orgId: elsewhere,
          viewerId: people.james,
          readsCourse: true,
        }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });
  });

  describe("the progress a course row carries", () => {
    it("shows each person the same figures as their own course progress", async () => {
      const links = fakeAssetLinks({ sign: async (key) => `https://signed.test/${key}` });
      const content = new DrizzleContentQueries(db, {
        roles: orgRoleSet(),
        fileUrls: createFileUrls((key) => `https://cdn.test/${key}`),
        links,
        categoryLists,
        logger: noopLogger,
      });
      for (const viewer of [people.james, people.tom, people.lucy]) {
        const scope: ReadScope = {
          orgId: org,
          viewerId: viewer,
          reads: { org: true, content: [] },
        };
        const row = await content.getCourse(courses.wheel, scope);
        const mine = await queries.getCourseProgress(courses.wheel, own(viewer));

        expect(row.lessonCount).toBe(mine.totalActivities);
        expect(row.progress).toEqual({
          percent: mine.progress,
          completedLessons: mine.completedActivities,
          startedLessons: mine.activities.filter((one) => one.status === "in-progress").length,
          completedAt: mine.completedAt,
          lastActivityAt: mine.lastActivityAt,
        });
      }
    });
  });

  describe("getPersonProgress", () => {
    it("returns one row per course an active grant opens, by title, with the totals, as the schema says", async () => {
      const progress = await queries.getPersonProgress(people.james, staff);

      expect(personProgressSchema.parse(progress)).toEqual(progress);
      expect(progress).toEqual({
        orgUserId: people.james,
        enrolled: 3,
        started: 2,
        completed: 1,
        avgProgress: 44,
        courses: [
          {
            courseId: courses.glaze,
            title: "Glazing",
            totalActivities: 2,
            completedActivities: 2,
            progress: 100,
            startedAt: new Date("2020-05-20T09:00:00Z"),
            lastActivityAt: new Date("2020-06-01T09:00:00Z"),
            completedAt: new Date("2020-06-01T09:00:00Z"),
          },
          {
            courseId: courses.kiln,
            title: "Kiln Firing",
            totalActivities: 0,
            completedActivities: 0,
            progress: 0,
            startedAt: null,
            lastActivityAt: null,
            completedAt: null,
          },
          {
            courseId: courses.wheel,
            title: "Wheel Throwing",
            totalActivities: 3,
            completedActivities: 1,
            progress: 33,
            startedAt: new Date("2020-05-01T09:00:00Z"),
            lastActivityAt: new Date("2020-05-04T09:00:00Z"),
            completedAt: null,
          },
        ],
      });
    });

    it("shows a course held both directly and through a bundle once, and only courses of a bundle", async () => {
      const james = await queries.getPersonProgress(people.james, staff);
      const tom = await queries.getPersonProgress(people.tom, staff);

      expect(james.courses.filter((row) => row.courseId === courses.wheel)).toHaveLength(1);
      expect(tom.courses.map((row) => row.title)).toEqual(["Kiln Firing", "Wheel Throwing"]);
      expect(tom).toMatchObject({ enrolled: 2, started: 1, completed: 1, avgProgress: 50 });
    });

    it("shows the same figures for a course as the person's own progress in it", async () => {
      const person = await queries.getPersonProgress(people.james, staff);
      const mine = await queries.getCourseProgress(courses.wheel, own(people.james));
      const row = person.courses.find((one) => one.courseId === courses.wheel);
      const { courseId, activities, ...figures } = mine;

      expect(activities).toHaveLength(figures.totalActivities);
      expect(row).toEqual({ courseId, title: "Wheel Throwing", ...figures });
    });

    it("leaves out courses held only through an expired or revoked grant", async () => {
      expect(await queries.getPersonProgress(people.emma, staff)).toEqual({
        orgUserId: people.emma,
        enrolled: 0,
        started: 0,
        completed: 0,
        avgProgress: 0,
        courses: [],
      });
      const oliver = await queries.getPersonProgress(people.oliver, staff);
      expect(oliver.courses.map((row) => row.title)).toEqual(["Glazing"]);
    });

    it("answers a person with no grant, and an invited person, like anyone else", async () => {
      expect(await queries.getPersonProgress(people.sarah, staff)).toMatchObject({
        enrolled: 0,
        courses: [],
      });
      expect(await queries.getPersonProgress(people.isla, staff)).toMatchObject({
        enrolled: 1,
        started: 0,
        avgProgress: 0,
        courses: [{ courseId: courses.kiln, progress: 0 }],
      });
    });

    it("answers not found for a person the organization does not have", async () => {
      for (const id of [genId("orgUser"), outsider]) {
        await expect(queries.getPersonProgress(id, staff)).rejects.toBeInstanceOf(NotFoundError);
      }
    });

    it("reads one organization only", async () => {
      const theirs = await queries.getPersonProgress(outsider, {
        orgId: elsewhere,
        viewerId: outsider,
      });

      expect(theirs).toMatchObject({ enrolled: 1, started: 1, completed: 0, avgProgress: 100 });
      expect(theirs.courses.map((row) => row.title)).toEqual(["Glass Blowing"]);
    });
  });

  describe("getMemberProgressSummary", () => {
    const school = genId("organization");
    const hannah = genId("orgUser");
    const george = genId("orgUser");
    const membership = genId("bundle");
    const titles = [
      "Raku",
      "Handbuilding",
      "Slip Casting",
      "Sgraffito",
      "Mosaics",
      "Firing",
      "Porcelain",
      "Stoneware",
      "Earthenware",
    ] as const;
    const shelf = Object.fromEntries(titles.map((title) => [title, genId("course")])) as Record<
      (typeof titles)[number],
      string
    >;
    const steps = Object.fromEntries(
      titles.map((title) => [title, [genId("activity"), genId("activity")]]),
    ) as Record<(typeof titles)[number], [string, string]>;
    const mine = (viewerId: string, orgId = school): QueryScope => ({ orgId, viewerId });

    async function opened(
      orgUserId: string,
      activityId: string,
      completed: boolean,
    ): Promise<void> {
      await record(
        orgUserId,
        ["activity", activityId],
        completed
          ? { started: "2021-02-01T09:00:00Z", completed: "2021-02-02T09:00:00Z" }
          : { started: "2021-02-01T09:00:00Z" },
        null,
        school,
      );
    }

    beforeAll(async () => {
      const owner = genId("user");
      await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
      await pool.query(
        "insert into organizations (id, name, slug, created_by) values ($1, 'Clay Works', $1, $2)",
        [school, owner],
      );
      await person(school, hannah);
      await person(school, george);
      for (const title of titles) {
        await course(school, shelf[title], title, title === "Porcelain" ? "draft" : "published");
        const unit = genId("module");
        await module(school, unit, shelf[title], "Unit", 0);
        await lesson(school, steps[title][0], unit, shelf[title], 1, { title: "One" });
        await lesson(school, steps[title][1], unit, shelf[title], 2, { title: "Two" });
      }
      await pool.query(
        "insert into bundles (org_id, id, name) values ($1, $2, 'Studio Membership')",
        [school, membership],
      );
      for (const title of ["Handbuilding", "Slip Casting", "Mosaics"] as const) {
        await pool.query(
          "insert into bundle_items (org_id, bundle_id, content_id) values ($1, $2, $3)",
          [school, membership, shelf[title]],
        );
      }
      await grant(hannah, { bundleId: membership }, "active", school);
      for (const title of ["Raku", "Slip Casting", "Sgraffito", "Firing", "Porcelain"] as const) {
        await grant(hannah, { contentId: shelf[title] }, "active", school);
      }
      await grant(hannah, { contentId: shelf.Earthenware }, "expired", school);
      await grant(george, { contentId: shelf.Raku }, "active", school);

      await opened(hannah, steps.Handbuilding[0], true);
      await opened(hannah, steps["Slip Casting"][0], false);
      for (const title of [
        "Sgraffito",
        "Mosaics",
        "Firing",
        "Porcelain",
        "Stoneware",
        "Earthenware",
      ] as const) {
        await opened(hannah, steps[title][0], true);
        await opened(hannah, steps[title][1], true);
      }
      await opened(george, steps.Raku[0], true);
      await opened(george, steps.Raku[1], true);
    });

    it("counts the published courses an active grant opens, each by the caller's progress, as the schema says", async () => {
      const summary = await queries.getMemberProgressSummary(mine(hannah));

      expect(memberProgressSummarySchema.parse(summary)).toEqual(summary);
      expect(summary).toEqual({ total: 6, notStarted: 1, inProgress: 2, completed: 3 });
    });

    it("answers zeros to a caller with no grant", async () => {
      const outsiderOfSchool = genId("orgUser");
      await person(school, outsiderOfSchool);

      expect(await queries.getMemberProgressSummary(mine(outsiderOfSchool))).toEqual({
        total: 0,
        notStarted: 0,
        inProgress: 0,
        completed: 0,
      });
    });

    it("matches the totals of the course list filtered by each progress state", async () => {
      const content = new DrizzleContentQueries(db, {
        roles: orgRoleSet(),
        fileUrls: createFileUrls((key) => `https://cdn.test/${key}`),
        links: fakeAssetLinks({ sign: async (key) => `https://signed.test/${key}` }),
        categoryLists,
        logger: noopLogger,
      });
      const viewers: [string, string][] = [
        [school, hannah],
        [school, george],
        ...Object.values(people).map((id): [string, string] => [org, id]),
        [elsewhere, outsider],
      ];
      for (const [orgId, viewerId] of viewers) {
        const scope: ReadScope = { orgId, viewerId, reads: { org: false, content: [] } };
        const totalOf = async (filter: Partial<ListCoursesQuery>) =>
          (await content.listCourses({ page: 1, pageSize: 1, ...filter }, scope)).total;
        const summary = await queries.getMemberProgressSummary(mine(viewerId, orgId));

        expect(summary).toEqual({
          total: await totalOf({ granted: true }),
          notStarted: await totalOf({ progress: "not_started" }),
          inProgress: await totalOf({ progress: "in_progress" }),
          completed: await totalOf({ progress: "completed" }),
        });
        expect(summary.notStarted + summary.inProgress + summary.completed).toBe(summary.total);
      }
    });
  });

  describe("getCourseAnalytics", () => {
    it("counts the people an active grant opens the course to, and each published activity, as the schema says", async () => {
      const analytics = await queries.getCourseAnalytics(courses.wheel, staff);

      expect(courseAnalyticsSchema.parse(analytics)).toEqual(analytics);
      expect(analytics).toEqual({
        courseId: courses.wheel,
        enrolled: 3,
        started: 2,
        completed: 1,
        avgProgress: 44,
        activities: [
          {
            activityId: lessons.welcome,
            title: "Welcome",
            moduleId: modules.intro,
            moduleTitle: "Intro",
            started: 2,
            completed: 2,
          },
          {
            activityId: lessons.centering,
            title: "Centering",
            moduleId: modules.week,
            moduleTitle: "Week 1",
            started: 2,
            completed: 1,
          },
          {
            activityId: lessons.pulling,
            title: "",
            moduleId: modules.week,
            moduleTitle: "Week 1",
            started: 1,
            completed: 1,
          },
        ],
      });
    });

    it("averages the same percentages the people's own progress shows", async () => {
      const analytics = await queries.getCourseAnalytics(courses.wheel, staff);
      const each = await Promise.all(
        [people.james, people.tom, people.lucy].map((viewer) =>
          queries.getCourseProgress(courses.wheel, own(viewer)),
        ),
      );
      const mean = each.reduce((sum, one) => sum + one.progress, 0) / each.length;

      expect(analytics.avgProgress).toBe(Math.round(mean));
      expect(analytics.started).toBe(each.filter((one) => one.startedAt !== null).length);
      expect(analytics.completed).toBe(each.filter((one) => one.completedAt !== null).length);
    });

    it("counts a person once who holds the course directly and through a bundle", async () => {
      const analytics = await queries.getCourseAnalytics(courses.kiln, staff);

      expect(analytics).toEqual({
        courseId: courses.kiln,
        enrolled: 3,
        started: 0,
        completed: 0,
        avgProgress: 0,
        activities: [],
      });
    });

    it("leaves out the progress of people whose grant expired or was revoked", async () => {
      const analytics = await queries.getCourseAnalytics(courses.wheel, staff);
      const centering = analytics.activities.find((row) => row.activityId === lessons.centering);

      expect(analytics.enrolled).toBe(3);
      expect(centering).toMatchObject({ started: 2, completed: 1 });
    });

    it("counts an unpublished course the same way", async () => {
      expect(await queries.getCourseAnalytics(courses.glaze, staff)).toMatchObject({
        enrolled: 2,
        started: 1,
        completed: 1,
        avgProgress: 50,
        activities: [
          { activityId: lessons.dipping, title: "Dipping", started: 1, completed: 1 },
          { activityId: lessons.brushing, title: "Brushing", started: 1, completed: 1 },
        ],
      });
    });

    it("answers not found for a course the organization does not have", async () => {
      for (const id of [genId("course"), courses.theirs, download]) {
        await expect(queries.getCourseAnalytics(id, staff)).rejects.toBeInstanceOf(NotFoundError);
      }
    });

    it("reads one organization only", async () => {
      const theirs = await queries.getCourseAnalytics(courses.theirs, {
        orgId: elsewhere,
        viewerId: outsider,
      });

      expect(theirs).toMatchObject({ enrolled: 1, started: 1, completed: 0, avgProgress: 100 });
      expect(theirs.activities).toEqual([
        expect.objectContaining({ activityId: lessons.theirs, started: 1, completed: 1 }),
      ]);
    });
  });
});
