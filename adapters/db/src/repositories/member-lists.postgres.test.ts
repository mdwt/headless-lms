import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import type { MemberCoursesQuery, MemberDownloadsQuery } from "@headless-lms/core/types";
import { runMigrations } from "../migrate.js";
import { DrizzleMemberRepository } from "./member.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("member course and download lists on Postgres", () => {
  let pool: pg.Pool;
  let member: DrizzleMemberRepository;
  const org = genId("organization");
  const other = genId("organization");
  const james = genId("orgUser");
  const emma = genId("orgUser");
  const olivia = genId("orgUser");
  const courses = {
    pottery: genId("course"),
    glazing: genId("course"),
    empty: genId("course"),
    kiln: genId("course"),
    raku: genId("course"),
    old: genId("course"),
    lapsed: genId("course"),
    elsewhere: genId("course"),
  };
  const lessons = {
    centring: genId("activity"),
    pulling: genId("activity"),
    trimming: genId("activity"),
    draft: genId("activity"),
    notes: genId("activity"),
    outline: genId("activity"),
    dipping: genId("activity"),
    loading: genId("activity"),
    firing: genId("activity"),
  };
  const downloads = {
    recipes: genId("download"),
    kilns: genId("download"),
    sketches: genId("download"),
    drafts: genId("download"),
  };
  const bundle = genId("bundle");

  async function course(
    orgId: string,
    id: string,
    title: string,
    category: string,
    status: "draft" | "published" = "published",
  ): Promise<string> {
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'course')", [
      orgId,
      id,
    ]);
    await pool.query(
      "insert into courses (org_id, id, title, slug, category, status) values ($1, $2, $3, $2, $4, $5)",
      [orgId, id, title, category, status],
    );
    const module = genId("module");
    await pool.query(
      "insert into modules (org_id, id, course_id, title, seq) values ($1, $2, $3, 'Basics', 1)",
      [orgId, module, id],
    );
    return module;
  }

  async function lesson(
    module: string,
    courseId: string,
    id: string,
    seq: number,
    settings: unknown,
  ): Promise<void> {
    await pool.query(
      "insert into activities (org_id, id, module_id, course_id, seq, settings) values ($1, $2, $3, $4, $5, $6)",
      [org, id, module, courseId, seq, settings === null ? null : JSON.stringify(settings)],
    );
  }

  async function progress(orgUserId: string, targetId: string, completed: boolean): Promise<void> {
    await pool.query(
      `insert into progress_records (org_id, id, org_user_id, target_type, target_id, completed_at)
       values ($1, $2, $3, 'activity', $4, case when $5 then now() end)`,
      [org, genId("progress"), orgUserId, targetId, completed],
    );
  }

  async function courseRecord(orgUserId: string, courseId: string, lastActivityAt: string) {
    await pool.query(
      `insert into progress_records (org_id, id, org_user_id, target_type, target_id, last_activity_at)
       values ($1, $2, $3, 'course', $4, $5)`,
      [org, genId("progress"), orgUserId, courseId, lastActivityAt],
    );
  }

  async function grant(
    orgUserId: string,
    target: { contentId?: string; bundleId?: string },
    state: "active" | "revoked" | "expired" = "active",
  ): Promise<void> {
    await pool.query(
      `insert into entitlements (org_id, id, org_user_id, content_id, bundle_id, status, source, expires_at)
       values ($1, $2, $3, $4, $5, $6, 'manual', $7)`,
      [
        org,
        genId("entitlement"),
        orgUserId,
        target.contentId ?? null,
        target.bundleId ?? null,
        state === "revoked" ? "revoked" : "active",
        state === "expired" ? "2020-01-01T00:00:00Z" : null,
      ],
    );
  }

  async function download(
    id: string,
    title: string,
    category: string,
    files: ("ready" | "pending")[],
    status: "draft" | "published" = "published",
  ): Promise<void> {
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'download')", [
      org,
      id,
    ]);
    await pool.query(
      "insert into downloads (org_id, id, title, slug, category, status) values ($1, $2, $3, $2, $4, $5)",
      [org, id, title, category, status],
    );
    for (const [seq, fileStatus] of files.entries()) {
      const asset = genId("asset");
      await pool.query(
        "insert into assets (org_id, id, key, kind, filename, content_type, status, uploaded_by) values ($1, $2, $2, 'document', 'recipe.pdf', 'application/pdf', $3, 'ou_owner')",
        [org, asset, fileStatus],
      );
      await pool.query(
        "insert into download_assets (org_id, id, download_id, asset_id, seq) values ($1, $2, $3, $4, $5)",
        [org, genId("downloadAsset"), id, asset, seq],
      );
    }
  }

  const coursesOf = (orgUserId: string, query: Partial<MemberCoursesQuery> = {}, orgId = org) =>
    member.courses(orgId, orgUserId, { page: 1, pageSize: 20, ...query });
  const idsOf = async (orgUserId: string, query: Partial<MemberCoursesQuery> = {}) =>
    (await coursesOf(orgUserId, query)).rows.map((row) => row.id);
  const downloadsOf = (orgUserId: string, query: Partial<MemberDownloadsQuery> = {}) =>
    member.downloads(org, orgUserId, { page: 1, pageSize: 20, ...query });
  const byId = (direction: "asc" | "desc", ...ids: string[]) =>
    [...ids].sort((a, b) => (a < b ? -1 : 1) * (direction === "asc" ? 1 : -1));

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    member = new DrizzleMemberRepository(drizzle(pool));
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    for (const id of [org, other]) {
      await pool.query(
        "insert into organizations (id, name, slug, owner_id) values ($1, 'Clay Studio', $1, $2)",
        [id, owner],
      );
    }
    for (const orgUserId of [james, emma, olivia]) {
      const user = genId("user");
      await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@test`]);
      await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
        org,
        orgUserId,
        user,
      ]);
    }

    const pottery = await course(org, courses.pottery, "Wheel Throwing", "Ceramics");
    await lesson(pottery, courses.pottery, lessons.centring, 1, {
      title: "Centring",
      published: true,
    });
    await lesson(pottery, courses.pottery, lessons.pulling, 2, { title: "Pulling walls" });
    await lesson(pottery, courses.pottery, lessons.trimming, 3, null);
    await lesson(pottery, courses.pottery, lessons.draft, 4, { title: "Glaze", published: false });
    await lesson(pottery, courses.pottery, lessons.notes, 5, "Notes");
    await lesson(pottery, courses.pottery, lessons.outline, 6, ["title"]);
    const glazing = await course(org, courses.glazing, "Glazing", "Ceramics");
    await lesson(glazing, courses.glazing, lessons.dipping, 1, { title: "Dipping" });
    await course(org, courses.empty, "Coming soon", "Ceramics");
    const kiln = await course(org, courses.kiln, "Kiln Safety", "Safety");
    await lesson(kiln, courses.kiln, lessons.loading, 1, { title: "Loading" });
    await lesson(kiln, courses.kiln, lessons.firing, 2, { title: "Firing" });
    await course(org, courses.raku, "Raku", "Ceramics", "draft");
    await course(org, courses.old, "Old Glazes", "Ceramics");
    await course(org, courses.lapsed, "Lapsed", "Ceramics");
    await course(other, courses.elsewhere, "Elsewhere", "Ceramics");

    await download(downloads.recipes, "Glaze Recipes", "Ceramics", ["ready", "ready", "pending"]);
    await download(downloads.kilns, "Kiln Logs", "Safety", ["pending"]);
    await download(downloads.sketches, "Sketches", "Ceramics", ["ready"]);
    await download(downloads.drafts, "Drafts", "Ceramics", ["ready"], "draft");

    await pool.query("insert into bundles (org_id, id, name) values ($1, $2, 'Studio pass')", [
      org,
      bundle,
    ]);
    for (const contentId of [courses.kiln, courses.pottery, downloads.sketches]) {
      await pool.query(
        "insert into bundle_items (org_id, bundle_id, content_id) values ($1, $2, $3)",
        [org, bundle, contentId],
      );
    }

    for (const contentId of [
      courses.pottery,
      courses.glazing,
      courses.empty,
      courses.raku,
      downloads.recipes,
      downloads.kilns,
      downloads.drafts,
    ]) {
      await grant(james, { contentId });
    }
    await grant(james, { bundleId: bundle });
    await grant(james, { contentId: courses.old }, "revoked");
    await grant(james, { contentId: courses.lapsed }, "expired");
    await grant(emma, { contentId: courses.pottery });
    await grant(olivia, { bundleId: bundle });
    await grant(olivia, { contentId: courses.glazing });

    await progress(james, lessons.centring, true);
    await progress(james, lessons.pulling, true);
    await progress(james, lessons.trimming, false);
    await progress(james, lessons.draft, true);
    await progress(james, lessons.dipping, true);
    await courseRecord(james, courses.pottery, "2026-05-03T09:00:00Z");
    await courseRecord(james, courses.glazing, "2026-05-05T09:00:00Z");
    await progress(emma, lessons.notes, true);
    await courseRecord(emma, courses.pottery, "2026-05-01T09:00:00Z");
    for (const lessonId of [lessons.centring, lessons.pulling, lessons.notes, lessons.draft]) {
      await progress(olivia, lessonId, true);
    }
    await progress(olivia, lessons.trimming, false);
    await progress(olivia, lessons.loading, true);
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("pages the published courses a person holds, directly or through a bundle, once each, with lesson counts", async () => {
    const page = await coursesOf(james);
    expect(page.total).toBe(4);
    expect(page.rows).toEqual([
      { id: courses.glazing, totalActivities: 1, completedActivities: 1, inProgressActivities: 0 },
      { id: courses.pottery, totalActivities: 5, completedActivities: 2, inProgressActivities: 1 },
      ...byId("desc", courses.empty, courses.kiln).map((id) => ({
        id,
        totalActivities: id === courses.kiln ? 2 : 0,
        completedActivities: 0,
        inProgressActivities: 0,
      })),
    ]);
  });

  it("filters by the person's progress on the course", async () => {
    expect(await idsOf(james, { progress: "in_progress" })).toEqual([courses.pottery]);
    expect(await idsOf(james, { progress: "completed" })).toEqual([courses.glazing]);
    expect(await idsOf(james, { progress: "not_started" })).toEqual(
      byId("desc", courses.empty, courses.kiln),
    );
    expect((await coursesOf(james, { progress: "completed", pageSize: 1 })).total).toBe(1);
    expect((await coursesOf(james, { progress: "not_started", pageSize: 1 })).total).toBe(2);
  });

  it("sorts by title, progress, last activity and dates, ties on id in the same direction", async () => {
    expect(await idsOf(james, { sort: "title" })).toEqual([
      courses.empty,
      courses.glazing,
      courses.kiln,
      courses.pottery,
    ]);
    expect(await idsOf(james, { sort: "-title" })).toEqual([
      courses.pottery,
      courses.kiln,
      courses.glazing,
      courses.empty,
    ]);
    expect(await idsOf(james, { sort: "-progress" })).toEqual([
      courses.glazing,
      courses.pottery,
      ...byId("desc", courses.empty, courses.kiln),
    ]);
    expect(await idsOf(james, { sort: "progress" })).toEqual([
      ...byId("asc", courses.empty, courses.kiln),
      courses.pottery,
      courses.glazing,
    ]);
    expect(await idsOf(james, { sort: "lastActivityAt" })).toEqual([
      courses.pottery,
      courses.glazing,
      ...byId("asc", courses.empty, courses.kiln),
    ]);
    expect(await idsOf(james, { sort: "category" })).toEqual([
      ...byId("asc", courses.pottery, courses.glazing, courses.empty),
      courses.kiln,
    ]);
    expect(await idsOf(james, { sort: "-createdAt" })).toHaveLength(4);
  });

  it("searches titles and categories, matching the search literally", async () => {
    expect(await idsOf(james, { search: "kiln", sort: "title" })).toEqual([courses.kiln]);
    expect(await idsOf(james, { search: "CERAM", sort: "title" })).toEqual([
      courses.empty,
      courses.glazing,
      courses.pottery,
    ]);
    expect(await idsOf(james, { search: "%" })).toEqual([]);
  });

  it("counts a person's courses by their progress in one query, matching the filters", async () => {
    expect(await member.summary(org, james)).toEqual({
      courses: { notStarted: 2, inProgress: 1, completed: 1 },
      lessons: { completed: 3 },
    });
    for (const [state, key] of [
      ["not_started", "notStarted"],
      ["in_progress", "inProgress"],
      ["completed", "completed"],
    ] as const) {
      expect((await coursesOf(james, { progress: state })).total).toBe(
        (await member.summary(org, james)).courses[key],
      );
    }
    expect(await member.summary(org, emma)).toEqual({
      courses: { notStarted: 0, inProgress: 1, completed: 0 },
      lessons: { completed: 1 },
    });
    expect(await member.summary(other, james)).toEqual({
      courses: { notStarted: 0, inProgress: 0, completed: 0 },
      lessons: { completed: 0 },
    });
  });

  it("counts the published lessons a person completed as the sum over every page of their course list", async () => {
    const first = await coursesOf(olivia, { pageSize: 1 });
    const rows = [...first.rows];
    for (let page = 2; page <= first.total; page += 1) {
      rows.push(...(await coursesOf(olivia, { page, pageSize: 1 })).rows);
    }
    expect(rows.map((row) => [row.id, row.completedActivities]).sort()).toEqual(
      [
        [courses.glazing, 0],
        [courses.kiln, 1],
        [courses.pottery, 3],
      ].sort(),
    );
    const summary = await member.summary(org, olivia);
    expect(summary.lessons.completed).toBe(
      rows.reduce((sum, row) => sum + row.completedActivities, 0),
    );
    expect(summary).toEqual({
      courses: { notStarted: 1, inProgress: 2, completed: 0 },
      lessons: { completed: 4 },
    });
  });

  it("pages in the database", async () => {
    const page = await coursesOf(james, { sort: "title", page: 2, pageSize: 3 });
    expect(page).toEqual({
      rows: [expect.objectContaining({ id: courses.pottery })],
      total: 4,
      page: 2,
      pageSize: 3,
    });
    expect((await coursesOf(james, { page: 3, pageSize: 3 })).rows).toEqual([]);
  });

  it("counts each person's own progress, in the organization asked for", async () => {
    expect((await coursesOf(emma)).rows).toEqual([
      { id: courses.pottery, totalActivities: 5, completedActivities: 1, inProgressActivities: 0 },
    ]);
    expect(await coursesOf(james, {}, other)).toEqual({
      rows: [],
      total: 0,
      page: 1,
      pageSize: 20,
    });
  });

  it("pages the published downloads a person holds with their ready files, by title by default", async () => {
    expect(await downloadsOf(james)).toEqual({
      rows: [
        { id: downloads.recipes, fileCount: 2 },
        { id: downloads.kilns, fileCount: 0 },
        { id: downloads.sketches, fileCount: 1 },
      ],
      total: 3,
      page: 1,
      pageSize: 20,
    });
    expect((await downloadsOf(emma)).rows).toEqual([]);
  });

  it("sorts, searches and pages downloads", async () => {
    expect((await downloadsOf(james, { sort: "-title" })).rows.map((row) => row.id)).toEqual([
      downloads.sketches,
      downloads.kilns,
      downloads.recipes,
    ]);
    expect((await downloadsOf(james, { sort: "-category" })).rows.map((row) => row.id)).toEqual([
      downloads.kilns,
      ...byId("desc", downloads.recipes, downloads.sketches),
    ]);
    expect((await downloadsOf(james, { search: "safety" })).rows.map((row) => row.id)).toEqual([
      downloads.kilns,
    ]);
    expect(await downloadsOf(james, { page: 2, pageSize: 2 })).toEqual({
      rows: [{ id: downloads.sketches, fileCount: 1 }],
      total: 3,
      page: 2,
      pageSize: 2,
    });
  });
});
