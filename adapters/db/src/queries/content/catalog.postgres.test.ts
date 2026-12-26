import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { createFileUrls, fakeAssetLinks } from "@headless-lms/core/assets";
import type { ContentListScope, ReadScope } from "@headless-lms/core/content";
import type { PermissionReach } from "@headless-lms/core/shared/queries";
import {
  activityDetailSchema,
  activityListItemSchema,
  bundleDetailSchema,
  bundleListItemSchema,
  contentListItemSchema,
  courseDetailSchema,
  courseListItemSchema,
  downloadDetailSchema,
  downloadListItemSchema,
  moduleListItemSchema,
} from "@headless-lms/core/schemas";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import { genId } from "@headless-lms/core/shared/id";
import { createCapturingLogger, noopLogger } from "@headless-lms/core/shared/logger";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type { ListCoursesQuery, ListDownloadsQuery } from "@headless-lms/core/types";
import { orgRoleSet } from "@headless-lms/core/organizations";
import { runMigrations } from "../../migrate.js";
import { DrizzleContentQueries } from "../content.js";
import { categoryLists, linksWithBrokenHosts } from "../testing.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("content queries on Postgres", () => {
  let pool: pg.Pool;
  let queries: DrizzleContentQueries;
  const org = genId("organization");
  const elsewhere = genId("organization");
  const sarah = genId("orgUser");
  const james = genId("orgUser");
  const emma = genId("orgUser");
  const courses = {
    basics: genId("course"),
    grammar: genId("course"),
    advanced: genId("course"),
    cooking: genId("course"),
    empty: genId("course"),
  };
  const foreign = genId("course");
  const downloads = {
    kit: genId("download"),
    notes: genId("download"),
    draft: genId("download"),
  };
  const community = genId("community");
  const event = genId("event");
  const bundles = { starter: genId("bundle"), empty: genId("bundle") };
  const files = {
    cover: genId("asset"),
    draftCover: genId("asset"),
    video: genId("asset"),
    slides: genId("asset"),
    workbook: genId("asset"),
    answers: genId("asset"),
    pending: genId("asset"),
  };
  const modules = { week1: genId("module"), week2: genId("module") };
  const lessons = {
    hello: genId("activity"),
    numbers: genId("activity"),
    verbs: genId("activity"),
    draft: genId("activity"),
  };
  const fileUrls = createFileUrls((key) => `https://cdn.test/${key}`);
  const withName = (url: string, saveAs?: string) =>
    saveAs === undefined ? url : `${url}?as=${saveAs}`;
  const links = fakeAssetLinks({
    sign: async (key, saveAs) => withName(`https://signed.test/${key}`, saveAs),
    video: async ({ id, host, key }, saveAs) =>
      host === "storage"
        ? { url: withName(`https://video.test/${id}/${key}`, saveAs), delivery: "file" }
        : { url: withName(`https://${host}.test/${id}/${key}.m3u8`, saveAs), delivery: "hls" },
    videoDownload: async ({ id, host, key }, saveAs) =>
      host === "storage" ? withName(`https://saved.test/${id}/${key}`, saveAs) : null,
  });
  const ALL: PermissionReach = { org: true, content: [] };
  const NONE: PermissionReach = { org: false, content: [] };

  const admin: ReadScope = { orgId: org, viewerId: james, reads: ALL };
  const member: ReadScope = { orgId: org, viewerId: sarah, reads: NONE };
  const tutor: ReadScope = {
    orgId: org,
    viewerId: sarah,
    reads: { org: false, content: [courses.advanced] },
  };
  const plain: QueryScope = { orgId: org, viewerId: james };

  async function person(orgId: string, orgUserId: string): Promise<void> {
    const userId = genId("user");
    await pool.query("insert into users (id, external_id, email) values ($1, $2, $3)", [
      userId,
      `ba_${userId}`,
      `${userId}@example.com`,
    ]);
    await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
      orgId,
      orgUserId,
      userId,
    ]);
  }

  async function asset(
    id: string,
    filename: string,
    contentType: string,
    size: number,
    status: "ready" | "pending" | "processing" | "failed" = "ready",
    host = "storage",
  ): Promise<void> {
    await pool.query(
      `insert into assets (org_id, id, key, kind, filename, content_type, size, status, uploaded_by, host)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        org,
        id,
        `${org}/${id}`,
        contentType.startsWith("image/")
          ? "image"
          : contentType.startsWith("video/")
            ? "video"
            : "document",
        filename,
        contentType,
        size,
        status,
        james,
        host,
      ],
    );
  }

  async function course(
    orgId: string,
    id: string,
    title: string,
    values: { status?: string; category?: string; thumbnail?: string; createdAt: string },
  ): Promise<void> {
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'course')", [
      orgId,
      id,
    ]);
    await pool.query(
      `insert into courses (org_id, id, title, slug, status, category, thumbnail_asset_id, created_at, updated_at)
       values ($1, $2, $3, $2, $4, $5, $6, $7, $7)`,
      [
        orgId,
        id,
        title,
        values.status ?? "published",
        values.category ?? "",
        values.thumbnail ?? null,
        values.createdAt,
      ],
    );
  }

  async function download(
    id: string,
    title: string,
    values: { status?: string; category?: string; thumbnail?: string; createdAt: string },
  ): Promise<void> {
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'download')", [
      org,
      id,
    ]);
    await pool.query(
      `insert into downloads (org_id, id, title, slug, status, category, thumbnail_asset_id, created_at, updated_at)
       values ($1, $2, $3, $2, $4, $5, $6, $7, $7)`,
      [
        org,
        id,
        title,
        values.status ?? "published",
        values.category ?? "",
        values.thumbnail ?? null,
        values.createdAt,
      ],
    );
  }

  async function activity(
    id: string,
    moduleId: string,
    seq: number,
    settings: Record<string, unknown> | null,
  ): Promise<void> {
    await pool.query(
      "insert into activities (org_id, id, module_id, course_id, seq, settings) values ($1, $2, $3, $4, $5, $6)",
      [org, id, moduleId, courses.basics, seq, settings === null ? null : JSON.stringify(settings)],
    );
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
    target: ["activity" | "course", string],
    completedAt: string | null,
  ): Promise<void> {
    await pool.query(
      `insert into progress_records (org_id, id, org_user_id, target_type, target_id, completed_at)
       values ($1, $2, $3, $4, $5, $6)`,
      [org, genId("progress"), orgUserId, target[0], target[1], completedAt],
    );
  }

  function readsWithBrokenHosts() {
    const captured = createCapturingLogger();
    const reads = new DrizzleContentQueries(drizzle(pool), {
      roles: orgRoleSet(),
      fileUrls,
      links: linksWithBrokenHosts(captured.logger),
      categoryLists,
      logger: captured.logger,
    });
    return { reads, entries: captured.entries };
  }

  const listCourses = (scope: ReadScope, query: Partial<ListCoursesQuery> = {}) =>
    queries.listCourses({ page: 1, pageSize: 20, ...query }, scope);
  const listDownloads = (scope: ReadScope, query: Partial<ListDownloadsQuery> = {}) =>
    queries.listDownloads({ page: 1, pageSize: 20, ...query }, scope);
  const titles = (rows: { title: string }[]) => rows.map((row) => row.title);

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    queries = new DrizzleContentQueries(drizzle(pool), {
      roles: orgRoleSet(),
      fileUrls,
      links,
      categoryLists,
      logger: noopLogger,
    });
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    for (const id of [org, elsewhere]) {
      await pool.query(
        "insert into organizations (id, name, slug, created_by) values ($1, 'Spanish in 90 Days', $1, $2)",
        [id, owner],
      );
    }
    await person(org, sarah);
    await person(org, james);
    await person(org, emma);

    await asset(files.cover, "cover.png", "image/png", 100);
    await asset(files.draftCover, "draft.png", "image/png", 100);
    await asset(files.video, "hello.mp4", "video/mp4", 5000);
    await asset(files.slides, "hello.pdf", "application/pdf", 300);
    await asset(files.workbook, "workbook.pdf", "application/pdf", 2048);
    await asset(files.answers, "answers.pdf", "application/pdf", 1024);
    await asset(files.pending, "later.pdf", "application/pdf", 9999, "pending");

    await course(org, courses.basics, "Spanish Basics", {
      category: "Language",
      thumbnail: files.cover,
      createdAt: "2026-01-01T09:00:00Z",
    });
    await course(org, courses.grammar, "spanish grammar", {
      category: "Language",
      createdAt: "2026-01-02T09:00:00Z",
    });
    await course(org, courses.advanced, "Advanced Spanish", {
      status: "draft",
      category: "Language",
      thumbnail: files.draftCover,
      createdAt: "2026-01-03T09:00:00Z",
    });
    await course(org, courses.cooking, "Cooking with Emma", {
      category: "Food",
      createdAt: "2026-01-04T09:00:00Z",
    });
    await course(org, courses.empty, "Empty course", { createdAt: "2026-01-05T09:00:00Z" });
    await course(elsewhere, foreign, "Glass Blowing", { createdAt: "2026-01-06T09:00:00Z" });
    await pool.query(
      "insert into settings (org_id, namespace, scope_id, value) values ($1, 'content', $2, $3)",
      [org, courses.basics, JSON.stringify({ transcriptDownloads: true })],
    );

    await pool.query(
      "insert into modules (org_id, id, course_id, title, seq) values ($1, $2, $3, 'Week 2', 1), ($1, $4, $3, 'Week 1', 0)",
      [org, modules.week2, courses.basics, modules.week1],
    );
    await activity(lessons.numbers, modules.week1, 1, {
      title: "  Numbers ",
      content: { type: "plate", config: [] },
    });
    await activity(lessons.hello, modules.week1, 0, { title: "Hello", published: true });
    await activity(lessons.verbs, modules.week2, 0, null);
    await activity(lessons.draft, modules.week2, 1, { title: "Later", published: false });
    await pool.query(
      `insert into activity_assets (org_id, id, activity_id, asset_id, seq)
       values ($1, $2, $3, $4, 1), ($1, $5, $3, $6, 0), ($1, $7, $3, $8, 2)`,
      [
        org,
        genId("activityAsset"),
        lessons.hello,
        files.slides,
        genId("activityAsset"),
        files.video,
        genId("activityAsset"),
        files.pending,
      ],
    );

    await download(downloads.kit, "Starter kit", {
      category: "Kits",
      thumbnail: files.cover,
      createdAt: "2026-02-01T09:00:00Z",
    });
    await download(downloads.notes, "class notes", { createdAt: "2026-02-02T09:00:00Z" });
    await download(downloads.draft, "Unfinished kit", {
      status: "draft",
      category: "Kits",
      thumbnail: files.draftCover,
      createdAt: "2026-02-03T09:00:00Z",
    });
    await pool.query(
      `insert into download_assets (org_id, id, download_id, asset_id, seq, display_name)
       values ($1, $2, $3, $4, 1, null), ($1, $5, $3, $6, 0, 'Workbook'), ($1, $7, $3, $8, 2, 'Later')`,
      [
        org,
        genId("downloadAsset"),
        downloads.kit,
        files.answers,
        genId("downloadAsset"),
        files.workbook,
        genId("downloadAsset"),
        files.pending,
      ],
    );

    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'community')", [
      org,
      community,
    ]);
    await pool.query(
      "insert into communities (org_id, id, title, slug, status) values ($1, $2, 'Spring cohort', $2, 'published')",
      [org, community],
    );
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'event')", [
      org,
      event,
    ]);
    await pool.query(
      `insert into events (org_id, id, title, status, starts_at, ends_at, time_zone)
       values ($1, $2, 'Spanish live call', 'canceled', '2026-06-01T09:00:00Z', '2026-06-01T10:00:00Z', 'UTC')`,
      [org, event],
    );

    await pool.query(
      `insert into bundles (org_id, id, name, created_at, updated_at)
       values ($1, $2, 'Starter pack', '2026-03-01T09:00:00Z', '2026-03-01T09:00:00Z'),
              ($1, $3, 'empty shelf', '2026-03-02T09:00:00Z', '2026-03-02T09:00:00Z')`,
      [org, bundles.starter, bundles.empty],
    );
    await pool.query(
      `insert into bundle_items (org_id, bundle_id, content_id, created_at)
       values ($1, $2, $3, '2026-03-01T10:00:00Z'), ($1, $2, $4, '2026-03-01T09:30:00Z')`,
      [org, bundles.starter, downloads.kit, courses.grammar],
    );

    await grant(sarah, { contentId: courses.basics });
    await grant(sarah, { bundleId: bundles.starter });
    await grant(sarah, { contentId: courses.advanced });
    await grant(sarah, { contentId: courses.cooking }, "revoked");
    await grant(sarah, { contentId: downloads.draft });
    await grant(emma, { contentId: downloads.kit });
    await grant(james, { contentId: downloads.kit }, "revoked");

    await progress(sarah, ["activity", lessons.hello], "2026-05-01T09:00:00Z");
    await progress(sarah, ["activity", lessons.numbers], null);
    await progress(sarah, ["activity", lessons.draft], "2026-05-02T09:00:00Z");
    await progress(sarah, ["course", courses.grammar], "2026-05-03T09:00:00Z");
    await progress(james, ["activity", lessons.verbs], "2026-05-04T09:00:00Z");
  });

  afterAll(async () => {
    await pool?.end();
  });

  describe("listCourses", () => {
    it("lists every course of the organization to a caller who reads them all, newest first", async () => {
      const page = await listCourses(admin);

      expect(page.total).toBe(5);
      expect(titles(page.rows)).toEqual([
        "Empty course",
        "Cooking with Emma",
        "Advanced Spanish",
        "spanish grammar",
        "Spanish Basics",
      ]);
      for (const row of page.rows) {
        expect(courseListItemSchema.parse(row)).toEqual(row);
      }
    });

    it("returns the whole course with its settings, cover, lessons and no progress without a grant", async () => {
      const page = await listCourses(admin, { search: "basics" });

      expect(page.rows).toEqual([
        {
          orgId: org,
          id: courses.basics,
          type: "course",
          title: "Spanish Basics",
          slug: courses.basics,
          description: "",
          status: "published",
          category: "Language",
          thumbnailAssetId: files.cover,
          settings: { transcriptDownloads: true },
          createdAt: new Date("2026-01-01T09:00:00Z"),
          updatedAt: new Date("2026-01-01T09:00:00Z"),
          thumbnailUrl: `https://cdn.test/public/${org}/${courses.basics}/${files.cover}`,
          lessonCount: 3,
          progress: null,
        },
      ]);
    });

    it("lists only the published courses a grant opens to a caller without the permission", async () => {
      const page = await listCourses(member, { sort: "title" });

      expect(titles(page.rows)).toEqual(["Spanish Basics", "spanish grammar"]);
      expect(page.total).toBe(2);
    });

    it("adds the courses the permission covers to the ones a grant opens", async () => {
      const page = await listCourses(tutor, { sort: "title" });

      expect(titles(page.rows)).toEqual(["Advanced Spanish", "Spanish Basics", "spanish grammar"]);
      expect(titles((await listCourses(tutor, { permitted: true })).rows)).toEqual([
        "Advanced Spanish",
      ]);
      expect(titles((await listCourses(tutor, { permitted: false, sort: "title" })).rows)).toEqual([
        "Spanish Basics",
        "spanish grammar",
      ]);
    });

    it("carries the caller's progress over the published activities when a grant is held", async () => {
      const page = await listCourses(member, { sort: "title" });

      expect(page.rows.map((row) => [row.lessonCount, row.progress])).toEqual([
        [
          3,
          {
            percent: 33,
            completedLessons: 1,
            startedLessons: 1,
            completedAt: null,
            lastActivityAt: expect.any(Date),
          },
        ],
        [
          0,
          {
            percent: 0,
            completedLessons: 0,
            startedLessons: 0,
            completedAt: new Date("2026-05-03T09:00:00Z"),
            lastActivityAt: null,
          },
        ],
      ]);
    });

    it("filters by the state of the caller's progress over the courses a grant opens", async () => {
      expect(titles((await listCourses(member, { progress: "in_progress" })).rows)).toEqual([
        "Spanish Basics",
      ]);
      expect(titles((await listCourses(member, { progress: "not_started" })).rows)).toEqual([
        "spanish grammar",
      ]);
      expect((await listCourses(member, { progress: "completed" })).total).toBe(0);
      expect((await listCourses(admin, { progress: "in_progress" })).total).toBe(0);
    });

    it("sorts by the caller's progress and last activity, courses without one last", async () => {
      const granted: ReadScope = { ...admin, viewerId: sarah };

      expect(titles((await listCourses(member, { sort: "-progress" })).rows)).toEqual([
        "Spanish Basics",
        "spanish grammar",
      ]);
      expect(titles((await listCourses(granted, { sort: "progress" })).rows).slice(0, 2)).toEqual([
        "spanish grammar",
        "Spanish Basics",
      ]);
      expect(titles((await listCourses(granted, { sort: "-progress" })).rows).slice(0, 2)).toEqual([
        "Spanish Basics",
        "spanish grammar",
      ]);
      for (const sort of ["lastActivityAt", "-lastActivityAt"] as const) {
        expect(titles((await listCourses(member, { sort })).rows)).toEqual([
          "Spanish Basics",
          "spanish grammar",
        ]);
      }
    });

    it("signs the cover of a draft and gives none without a cover", async () => {
      const page = await listCourses(admin, { sort: "title" });
      const covers = Object.fromEntries(page.rows.map((row) => [row.id, row.thumbnailUrl]));

      expect(covers[courses.advanced]).toBe(`https://signed.test/${org}/${files.draftCover}`);
      expect(covers[courses.cooking]).toBeNull();
      expect(page.rows.find((row) => row.id === courses.cooking)?.settings).toEqual({
        transcriptDownloads: false,
      });
    });

    it("filters by status, category, search and grant", async () => {
      expect(titles((await listCourses(admin, { status: ["draft"] })).rows)).toEqual([
        "Advanced Spanish",
      ]);
      expect(titles((await listCourses(admin, { category: ["Food"] })).rows)).toEqual([
        "Cooking with Emma",
      ]);
      const allStatuses = await listCourses(admin, { status: ["draft", "published"] });
      expect(allStatuses.total).toBe((await listCourses(admin)).total);
      const twoCategories = await listCourses(admin, { category: ["Food", "Missing"] });
      expect(titles(twoCategories.rows)).toEqual(["Cooking with Emma"]);
      expect(titles((await listCourses(admin, { search: "SPANISH", sort: "title" })).rows)).toEqual(
        ["Advanced Spanish", "Spanish Basics", "spanish grammar"],
      );
      expect(titles((await listCourses(admin, { search: "food" })).rows)).toEqual([
        "Cooking with Emma",
      ]);
      expect(titles((await listCourses(admin, { search: "%" })).rows)).toEqual([]);
      expect(titles((await listCourses(admin, { search: "_" })).rows)).toEqual([]);
      const granted: ReadScope = { ...admin, viewerId: sarah };
      expect(titles((await listCourses(granted, { granted: true, sort: "title" })).rows)).toEqual([
        "Spanish Basics",
        "spanish grammar",
      ]);
      const notGranted = (await listCourses(granted, { granted: false, sort: "title" })).rows;
      expect(titles(notGranted)).toEqual(["Advanced Spanish", "Cooking with Emma", "Empty course"]);
      expect(notGranted.map((row) => row.progress)).toEqual([null, null, null]);
    });

    it("sorts by each key in both directions", async () => {
      expect(titles((await listCourses(admin, { sort: "-title" })).rows)).toEqual([
        "spanish grammar",
        "Spanish Basics",
        "Empty course",
        "Cooking with Emma",
        "Advanced Spanish",
      ]);
      expect(titles((await listCourses(admin, { sort: "createdAt" })).rows)[0]).toBe(
        "Spanish Basics",
      );
      expect(titles((await listCourses(admin, { sort: "-updatedAt" })).rows)[0]).toBe(
        "Empty course",
      );
      expect(titles((await listCourses(admin, { sort: "status" })).rows)[0]).toBe(
        "Advanced Spanish",
      );
      expect(titles((await listCourses(admin, { sort: "category" })).rows).slice(0, 2)).toEqual([
        "Empty course",
        "Cooking with Emma",
      ]);
      expect((await listCourses(admin, { sort: "slug" })).rows.map((row) => row.slug)).toEqual(
        Object.values(courses).sort(),
      );
    });

    it("pages in the database and keeps the total past the last page", async () => {
      const second = await listCourses(admin, { sort: "title", page: 2, pageSize: 2 });
      expect(titles(second.rows)).toEqual(["Empty course", "Spanish Basics"]);
      expect(second).toMatchObject({ total: 5, page: 2, pageSize: 2 });

      const beyond = await listCourses(admin, { page: 9, pageSize: 2 });
      expect(beyond).toEqual({ rows: [], total: 5, page: 9, pageSize: 2 });
    });

    it("reads one organization only", async () => {
      const page = await listCourses({ orgId: elsewhere, viewerId: james, reads: ALL });

      expect(titles(page.rows)).toEqual(["Glass Blowing"]);
    });
  });

  describe("getCourse", () => {
    it("returns the course in the shape of a list row", async () => {
      const course = await queries.getCourse(courses.basics, member);
      const [listed] = (await listCourses(member, { search: "basics" })).rows;

      expect(course).toEqual(listed);
      expect(courseDetailSchema.parse(course)).toEqual(course);
    });

    it("gives a draft to a caller the permission covers and to nobody else", async () => {
      expect((await queries.getCourse(courses.advanced, tutor)).status).toBe("draft");
      await expect(queries.getCourse(courses.advanced, member)).rejects.toThrow(NotFoundError);
    });

    it("answers not found for a revoked grant, another organization and an unknown id", async () => {
      await expect(queries.getCourse(courses.cooking, member)).rejects.toThrow(NotFoundError);
      await expect(queries.getCourse(foreign, admin)).rejects.toThrow(NotFoundError);
      await expect(queries.getCourse("crs_missing", admin)).rejects.toThrow(NotFoundError);
    });
  });

  describe("listModules", () => {
    it("returns the modules in order, each with its activities in order", async () => {
      const tree = await queries.listModules(courses.basics, admin);

      expect(tree.map((module) => [module.title, module.seq])).toEqual([
        ["Week 1", 0],
        ["Week 2", 1],
      ]);
      expect(tree.map((module) => module.activities)).toEqual([
        [
          { id: lessons.hello, seq: 0, title: "Hello", type: null, published: true },
          { id: lessons.numbers, seq: 1, title: "Numbers", type: "plate", published: true },
        ],
        [
          { id: lessons.verbs, seq: 0, title: null, type: null, published: true },
          { id: lessons.draft, seq: 1, title: "Later", type: null, published: false },
        ],
      ]);
      for (const module of tree) {
        expect(moduleListItemSchema.parse(module)).toEqual(module);
        expect(module).toMatchObject({ orgId: org, courseId: courses.basics });
      }
    });

    it("leaves draft activities out for a caller without the permission", async () => {
      const tree = await queries.listModules(courses.basics, member);

      expect(tree.map((module) => module.activities.map((activity) => activity.id))).toEqual([
        [lessons.hello, lessons.numbers],
        [lessons.verbs],
      ]);
    });

    it("returns no modules for a course without any, and not found for a course out of sight", async () => {
      expect(await queries.listModules(courses.empty, admin)).toEqual([]);
      await expect(queries.listModules(courses.advanced, member)).rejects.toThrow(NotFoundError);
      await expect(queries.listModules(foreign, admin)).rejects.toThrow(NotFoundError);
    });
  });

  describe("listActivities and getActivity", () => {
    it("lists the activities by module and position, each with its ready files in order", async () => {
      const activities = await queries.listActivities(courses.basics, admin);

      expect(activities.map((activity) => activity.id)).toEqual([
        lessons.hello,
        lessons.numbers,
        lessons.verbs,
        lessons.draft,
      ]);
      expect(activities[0]).toMatchObject({
        orgId: org,
        moduleId: modules.week1,
        courseId: courses.basics,
        seq: 0,
        settings: { title: "Hello", published: true },
        files: [
          {
            assetId: files.video,
            seq: 0,
            url: `https://video.test/${files.video}/${org}/${files.video}?as=hello.mp4`,
            delivery: "file",
            filename: "hello.mp4",
            contentType: "video/mp4",
            size: 5000,
            kind: "video",
            status: "ready",
          },
          {
            assetId: files.slides,
            seq: 1,
            url: `https://signed.test/${org}/${files.slides}?as=hello.pdf`,
            delivery: "file",
            filename: "hello.pdf",
            contentType: "application/pdf",
            size: 300,
            kind: "document",
            status: "ready",
          },
        ],
      });
      expect(activities[2]).toMatchObject({ settings: null, files: [] });
      for (const activity of activities) {
        expect(activityListItemSchema.parse(activity)).toEqual(activity);
      }
    });

    it("leaves draft activities out for a caller without the permission", async () => {
      const activities = await queries.listActivities(courses.basics, member);

      expect(activities.map((activity) => activity.id)).toEqual([
        lessons.hello,
        lessons.numbers,
        lessons.verbs,
      ]);
    });

    it("returns one activity in the shape of a list row", async () => {
      const activity = await queries.getActivity(lessons.hello, member);
      const [listed] = await queries.listActivities(courses.basics, member);

      expect(activity).toEqual(listed);
      expect(activityDetailSchema.parse(activity)).toEqual(activity);
    });

    it("answers not found for a draft without the permission, another organization, a missing activity and a hidden course", async () => {
      expect((await queries.getActivity(lessons.draft, admin)).id).toBe(lessons.draft);
      await expect(queries.getActivity(lessons.draft, member)).rejects.toThrow(NotFoundError);
      await expect(
        queries.getActivity(lessons.hello, { ...admin, orgId: elsewhere }),
      ).rejects.toThrow(NotFoundError);
      await expect(queries.getActivity("act_missing", admin)).rejects.toThrow(NotFoundError);
      await expect(
        queries.getActivity(lessons.hello, { ...member, viewerId: emma }),
      ).rejects.toThrow(NotFoundError);
      await expect(queries.listActivities(courses.cooking, member)).rejects.toThrow(NotFoundError);
      expect(await queries.listActivities(courses.empty, admin)).toEqual([]);
    });
  });

  describe("the video files of an activity", () => {
    const lesson = genId("activity");
    const videos = {
      streamed: genId("asset"),
      encoding: genId("asset"),
      failed: genId("asset"),
      handout: genId("asset"),
    };
    const filesOf = async () => (await queries.getActivity(lesson, admin)).files;

    beforeAll(async () => {
      await asset(videos.streamed, "lesson-1.mp4", "video/mp4", 5000, "ready", "cloudflare");
      await asset(videos.encoding, "lesson-2.mp4", "video/mp4", 5000, "processing", "cloudflare");
      await asset(videos.failed, "lesson-3.mp4", "video/mp4", 5000, "failed", "cloudflare");
      await asset(videos.handout, "handout.pdf", "application/pdf", 300);
      await activity(lesson, modules.week2, 9, { title: "Streamed", published: false });
      for (const [seq, id] of Object.values(videos).entries()) {
        await pool.query(
          "insert into activity_assets (org_id, id, activity_id, asset_id, seq) values ($1, $2, $3, $4, $5)",
          [org, genId("activityAsset"), lesson, id, seq],
        );
      }
    });

    afterAll(async () => {
      await pool.query("delete from activities where org_id = $1 and id = $2", [org, lesson]);
    });

    it("an activity file of a hosted video carries delivery hls and its playback link", async () => {
      const [video] = await filesOf();

      expect(video).toEqual({
        assetId: videos.streamed,
        seq: 0,
        url: `https://cloudflare.test/${videos.streamed}/${org}/${videos.streamed}.m3u8?as=lesson-1.mp4`,
        delivery: "hls",
        filename: "lesson-1.mp4",
        contentType: "video/mp4",
        size: 5000,
        kind: "video",
        status: "ready",
      });
    });

    it("an activity file that is not a video is a file", async () => {
      const handout = (await filesOf()).find((file) => file.assetId === videos.handout);

      expect(handout).toMatchObject({
        url: `https://signed.test/${org}/${videos.handout}?as=handout.pdf`,
        delivery: "file",
      });
    });

    it("the lesson read hands out no download link, of a video whose host keeps the original either", async () => {
      const kept = genId("asset");
      const stored = genId("asset");
      const videoDownload = vi.fn(links.videoDownload);
      const reads = new DrizzleContentQueries(drizzle(pool), {
        roles: orgRoleSet(),
        fileUrls,
        links: { ...links, videoDownload, downloadableHosts: () => ["storage", "mediaconvert"] },
        categoryLists,
        logger: noopLogger,
      });
      await asset(kept, "lesson-5.mp4", "video/mp4", 5000, "ready", "mediaconvert");
      await asset(stored, "lesson-6.mp4", "video/mp4", 5000);
      try {
        await pool.query(
          "insert into activity_assets (org_id, id, activity_id, asset_id, seq) values ($1, $2, $3, $4, 8), ($1, $5, $3, $6, 9)",
          [org, genId("activityAsset"), lesson, kept, genId("activityAsset"), stored],
        );

        const read = await reads.getActivity(lesson, admin);

        expect(activityDetailSchema.parse(read)).toEqual(read);
        const video = { contentType: "video/mp4", size: 5000, kind: "video", status: "ready" };
        expect(read.files.filter((file) => file.seq >= 3)).toEqual([
          {
            assetId: videos.handout,
            seq: 3,
            url: `https://signed.test/${org}/${videos.handout}?as=handout.pdf`,
            delivery: "file",
            filename: "handout.pdf",
            contentType: "application/pdf",
            size: 300,
            kind: "document",
            status: "ready",
          },
          {
            ...video,
            assetId: kept,
            seq: 8,
            url: `https://mediaconvert.test/${kept}/${org}/${kept}.m3u8?as=lesson-5.mp4`,
            delivery: "hls",
            filename: "lesson-5.mp4",
          },
          {
            ...video,
            assetId: stored,
            seq: 9,
            url: `https://video.test/${stored}/${org}/${stored}?as=lesson-6.mp4`,
            delivery: "file",
            filename: "lesson-6.mp4",
          },
        ]);
        expect(videoDownload).not.toHaveBeenCalled();
      } finally {
        await pool.query("delete from activity_assets where org_id = $1 and asset_id = any($2)", [
          org,
          [kept, stored],
        ]);
      }
    });

    it.each([
      ["is not wired", "unwired"],
      ["throws when it signs", "throwing"],
    ])("a video whose host %s is left out of its activity alone", async (_case, host) => {
      const { reads, entries } = readsWithBrokenHosts();
      const broken = genId("asset");
      await asset(broken, "lesson-4.mp4", "video/mp4", 5000, "ready", host);
      await pool.query(
        "insert into activity_assets (org_id, id, activity_id, asset_id, seq) values ($1, $2, $3, $4, 9), ($1, $5, $6, $4, 9)",
        [org, genId("activityAsset"), lesson, broken, genId("activityAsset"), lessons.numbers],
      );
      const logged = {
        level: "error",
        msg: expect.any(String),
        meta: expect.objectContaining({ assetId: broken, host }),
      };
      try {
        const activities = await reads.listActivities(courses.basics, admin);

        expect(
          activities.map((found) => [found.id, found.files.map((file) => file.assetId)]),
        ).toEqual([
          [lessons.hello, [files.video, files.slides]],
          [lessons.numbers, []],
          [lessons.verbs, []],
          [lessons.draft, []],
          [lesson, Object.values(videos)],
        ]);
        expect(entries).toEqual([logged]);

        entries.length = 0;
        expect(await reads.getActivity(lesson, admin)).toEqual(activities.at(-1));
        expect(entries).toEqual([logged]);
      } finally {
        await pool.query("delete from activity_assets where org_id = $1 and asset_id = $2", [
          org,
          broken,
        ]);
      }
    });

    it.each([
      ["processing", videos.encoding, 1, "lesson-2.mp4"],
      ["failed", videos.failed, 2, "lesson-3.mp4"],
    ])(
      "a %s video is listed with its status, and its host signs no link",
      async (status, id, seq, filename) => {
        const video = vi.fn(links.video);
        const reads = new DrizzleContentQueries(drizzle(pool), {
          roles: orgRoleSet(),
          fileUrls,
          links: { ...links, video },
          categoryLists,
          logger: noopLogger,
        });

        const read = await reads.getActivity(lesson, admin);

        expect(activityDetailSchema.parse(read)).toEqual(read);
        expect(read.files.find((file) => file.assetId === id)).toEqual({
          assetId: id,
          seq,
          status,
          url: null,
          delivery: null,
          filename,
          contentType: "video/mp4",
          size: 5000,
          kind: "video",
        });
        expect(video.mock.calls.map(([file]) => file.id)).toEqual([videos.streamed]);
      },
    );

    it("a processing video gets its link once it is ready, with no write to the activity", async () => {
      const status = (value: string) =>
        pool.query("update assets set status = $3 where org_id = $1 and id = $2", [
          org,
          videos.encoding,
          value,
        ]);
      await status("ready");
      try {
        expect((await filesOf())[1]).toMatchObject({
          assetId: videos.encoding,
          status: "ready",
          url: `https://cloudflare.test/${videos.encoding}/${org}/${videos.encoding}.m3u8?as=lesson-2.mp4`,
          delivery: "hls",
        });
      } finally {
        await status("processing");
      }
    });

    it("a file that has not arrived is left out", async () => {
      const pending = genId("asset");
      await asset(pending, "lesson-7.mp4", "video/mp4", 5000, "pending", "cloudflare");
      await pool.query(
        "insert into activity_assets (org_id, id, activity_id, asset_id, seq) values ($1, $2, $3, $4, 9)",
        [org, genId("activityAsset"), lesson, pending],
      );
      try {
        expect((await filesOf()).map((file) => file.assetId)).toEqual(Object.values(videos));
      } finally {
        await pool.query("delete from activity_assets where org_id = $1 and asset_id = $2", [
          org,
          pending,
        ]);
      }
    });
  });

  describe("listDownloads", () => {
    it("lists every download with its file count and size to a caller who reads them all", async () => {
      const page = await listDownloads(admin);

      expect(page.total).toBe(3);
      expect(page.rows.map((row) => [row.title, row.fileCount, row.totalSize])).toEqual([
        ["Unfinished kit", 0, 0],
        ["class notes", 0, 0],
        ["Starter kit", 2, 3072],
      ]);
      expect(page.rows[2]).toEqual({
        orgId: org,
        id: downloads.kit,
        type: "download",
        title: "Starter kit",
        slug: downloads.kit,
        description: "",
        status: "published",
        category: "Kits",
        thumbnailAssetId: files.cover,
        createdAt: new Date("2026-02-01T09:00:00Z"),
        updatedAt: new Date("2026-02-01T09:00:00Z"),
        thumbnailUrl: `https://cdn.test/public/${org}/${downloads.kit}/${files.cover}`,
        fileCount: 2,
        totalSize: 3072,
      });
      expect(page.rows[0]?.thumbnailUrl).toBe(`https://signed.test/${org}/${files.draftCover}`);
      for (const row of page.rows) {
        expect(downloadListItemSchema.parse(row)).toEqual(row);
      }
    });

    it("lists only the published downloads a grant opens to a caller without the permission", async () => {
      expect(titles((await listDownloads(member)).rows)).toEqual(["Starter kit"]);
      expect(
        titles(
          (await listDownloads({ ...member, reads: { org: false, content: [downloads.draft] } }))
            .rows,
        ),
      ).toEqual(["Unfinished kit", "Starter kit"]);
      const editor: ReadScope = { ...member, reads: { org: false, content: [downloads.draft] } };
      expect(titles((await listDownloads(editor, { permitted: true })).rows)).toEqual([
        "Unfinished kit",
      ]);
      expect(titles((await listDownloads(editor, { permitted: false })).rows)).toEqual([
        "Starter kit",
      ]);
      expect((await listDownloads({ ...member, viewerId: james })).total).toBe(0);
    });

    it("filters, sorts and pages in the database", async () => {
      expect(titles((await listDownloads(admin, { status: ["draft"] })).rows)).toEqual([
        "Unfinished kit",
      ]);
      expect(
        titles((await listDownloads(admin, { category: ["Kits"], sort: "title" })).rows),
      ).toEqual(["Starter kit", "Unfinished kit"]);
      expect(titles((await listDownloads(admin, { search: "NOTES" })).rows)).toEqual([
        "class notes",
      ]);
      expect(titles((await listDownloads(admin, { search: "kits", sort: "-title" })).rows)).toEqual(
        ["Unfinished kit", "Starter kit"],
      );
      const granted: ReadScope = { ...admin, viewerId: sarah };
      expect(titles((await listDownloads(granted, { granted: true })).rows)).toEqual([
        "Starter kit",
      ]);
      expect(
        titles((await listDownloads(granted, { granted: false, sort: "title" })).rows),
      ).toEqual(["class notes", "Unfinished kit"]);
      const paged = await listDownloads(admin, { sort: "title", page: 2, pageSize: 2 });
      expect(paged).toMatchObject({ total: 3, page: 2, pageSize: 2 });
      expect(titles(paged.rows)).toEqual(["Unfinished kit"]);
      expect((await listDownloads({ ...admin, orgId: elsewhere })).total).toBe(0);
    });
  });

  describe("getDownload", () => {
    const counted = admin;
    const uncounted = member;

    it("returns the download with its ready files in order and the people who hold it", async () => {
      const download = await queries.getDownload(downloads.kit, counted);

      expect(download).toMatchObject({
        id: downloads.kit,
        fileCount: 2,
        totalSize: 3072,
        accessCount: 2,
        files: [
          {
            assetId: files.workbook,
            seq: 0,
            displayName: "Workbook",
            filename: "workbook.pdf",
            contentType: "application/pdf",
            size: 2048,
            url: `https://signed.test/${org}/${files.workbook}?as=Workbook`,
          },
          {
            assetId: files.answers,
            seq: 1,
            displayName: null,
            filename: "answers.pdf",
            contentType: "application/pdf",
            size: 1024,
            url: `https://signed.test/${org}/${files.answers}?as=answers.pdf`,
          },
        ],
      });
      expect(downloadDetailSchema.parse(download)).toEqual(download);
    });

    it("gives the same download, with the count of holders, to a caller who opens it by a grant", async () => {
      const download = await queries.getDownload(downloads.kit, uncounted);

      expect(download.accessCount).toBe(2);
      expect(download.files).toHaveLength(2);
      expect(downloadDetailSchema.parse(download)).toEqual(download);
    });

    it("answers not found for a draft a grant names, another organization and an unknown id", async () => {
      await expect(queries.getDownload(downloads.draft, uncounted)).rejects.toThrow(NotFoundError);
      await expect(queries.getDownload(downloads.notes, uncounted)).rejects.toThrow(NotFoundError);
      await expect(
        queries.getDownload(downloads.kit, { ...counted, orgId: elsewhere }),
      ).rejects.toThrow(NotFoundError);
      expect((await queries.getDownload(downloads.draft, counted)).files).toEqual([]);
    });

    async function withVideo(
      host: string,
      displayName: string | null,
      read: (videoId: string) => Promise<void>,
    ): Promise<void> {
      const video = genId("asset");
      await asset(video, "lesson-1.mp4", "video/mp4", 5000, "ready", host);
      await pool.query(
        "insert into download_assets (org_id, id, download_id, asset_id, seq, display_name) values ($1, $2, $3, $4, 0, $5)",
        [org, genId("downloadAsset"), downloads.notes, video, displayName],
      );
      try {
        await read(video);
      } finally {
        await pool.query("delete from download_assets where org_id = $1 and asset_id = $2", [
          org,
          video,
        ]);
      }
    }

    it("a video file's link comes from videoDownload", async () => {
      await withVideo("storage", null, async (video) => {
        const { files: found } = await queries.getDownload(downloads.notes, counted);

        expect(found.map((file) => file.url)).toEqual([
          `https://saved.test/${video}/${org}/${video}?as=lesson-1.mp4`,
        ]);
      });
    });

    it("a video's display name without an extension gains the one of its filename", async () => {
      await withVideo("storage", "Lesson one", async (video) => {
        const { files: found } = await queries.getDownload(downloads.notes, counted);

        expect(found).toMatchObject([
          {
            displayName: "Lesson one",
            url: `https://saved.test/${video}/${org}/${video}?as=Lesson one.mp4`,
          },
        ]);
      });
    });

    it.each([
      ["is not wired", "unwired"],
      ["throws when it signs", "throwing"],
      ["hands out no file", "cloudflare"],
    ])("a video whose host %s is left out of the files and logged once", async (_case, host) => {
      const { reads, entries } = readsWithBrokenHosts();
      await pool.query(
        "insert into download_assets (org_id, id, download_id, asset_id, seq) values ($1, $2, $3, $4, 1)",
        [org, genId("downloadAsset"), downloads.notes, files.answers],
      );
      try {
        await withVideo(host, null, async (video) => {
          const download = await reads.getDownload(downloads.notes, counted);

          expect(download.files.map((file) => file.assetId)).toEqual([files.answers]);
          expect(downloadDetailSchema.parse(download)).toEqual(download);
          expect(entries).toEqual([
            {
              level: "error",
              msg: expect.any(String),
              meta: expect.objectContaining({ assetId: video, host }),
            },
          ]);
        });
      } finally {
        await pool.query("delete from download_assets where org_id = $1 and download_id = $2", [
          org,
          downloads.notes,
        ]);
      }
    });
  });

  describe("listBundles and getBundle", () => {
    it("lists the bundles with their items in the order they were added", async () => {
      const page = await queries.listBundles({ page: 1, pageSize: 20 }, plain);

      expect(page.total).toBe(2);
      expect(page.rows).toEqual([
        {
          orgId: org,
          id: bundles.empty,
          name: "empty shelf",
          createdAt: new Date("2026-03-02T09:00:00Z"),
          updatedAt: new Date("2026-03-02T09:00:00Z"),
          items: [],
        },
        {
          orgId: org,
          id: bundles.starter,
          name: "Starter pack",
          createdAt: new Date("2026-03-01T09:00:00Z"),
          updatedAt: new Date("2026-03-01T09:00:00Z"),
          items: [
            { contentId: courses.grammar, type: "course", title: "spanish grammar" },
            { contentId: downloads.kit, type: "download", title: "Starter kit" },
          ],
        },
      ]);
      for (const row of page.rows) {
        expect(bundleListItemSchema.parse(row)).toEqual(row);
      }
    });

    it("searches by name, sorts and pages in the database", async () => {
      const names = async (query: Parameters<typeof queries.listBundles>[0]) =>
        (await queries.listBundles(query, plain)).rows.map((row) => row.name);

      expect(await names({ page: 1, pageSize: 20, search: "STARTER" })).toEqual(["Starter pack"]);
      expect(await names({ page: 1, pageSize: 20, sort: "name" })).toEqual([
        "empty shelf",
        "Starter pack",
      ]);
      expect(await names({ page: 1, pageSize: 20, sort: "-name" })).toEqual([
        "Starter pack",
        "empty shelf",
      ]);
      expect(await names({ page: 1, pageSize: 20, sort: "createdAt" })).toEqual([
        "Starter pack",
        "empty shelf",
      ]);
      expect(await names({ page: 2, pageSize: 1, sort: "updatedAt" })).toEqual(["empty shelf"]);
      expect(
        (await queries.listBundles({ page: 1, pageSize: 20 }, { ...plain, orgId: elsewhere }))
          .total,
      ).toBe(0);
    });

    it("returns one bundle in the shape of a list row", async () => {
      const bundle = await queries.getBundle(bundles.starter, plain);
      const listed = (await queries.listBundles({ page: 1, pageSize: 20 }, plain)).rows[1];

      expect(bundle).toEqual(listed);
      expect(bundleDetailSchema.parse(bundle)).toEqual(bundle);
      await expect(queries.getBundle("bnd_missing", plain)).rejects.toThrow(NotFoundError);
      await expect(
        queries.getBundle(bundles.starter, { ...plain, orgId: elsewhere }),
      ).rejects.toThrow(NotFoundError);
    });
  });

  describe("listContent", () => {
    const everything: ContentListScope = {
      ...plain,
      communities: { reads: ALL, moderates: NONE },
      types: [
        { type: "course", reads: ALL },
        { type: "download", reads: ALL },
        { type: "community", reads: ALL },
        { type: "event", reads: ALL },
      ],
    };

    it("lists every type in one page, by title", async () => {
      const page = await queries.listContent({ page: 1, pageSize: 20 }, everything);

      expect(page.total).toBe(10);
      expect(page.rows.map((row) => [row.title, row.type, row.status])).toEqual([
        ["Advanced Spanish", "course", "draft"],
        ["class notes", "download", "published"],
        ["Cooking with Emma", "course", "published"],
        ["Empty course", "course", "published"],
        ["Spanish Basics", "course", "published"],
        ["spanish grammar", "course", "published"],
        ["Spanish live call", "event", "canceled"],
        ["Spring cohort", "community", "published"],
        ["Starter kit", "download", "published"],
        ["Unfinished kit", "download", "draft"],
      ]);
      for (const row of page.rows) {
        expect(contentListItemSchema.parse(row)).toEqual(row);
      }
    });

    it("keeps the types and items the scope covers", async () => {
      const page = await queries.listContent(
        { page: 1, pageSize: 20 },
        {
          ...plain,
          communities: { reads: NONE, moderates: NONE },
          types: [
            { type: "course", reads: { org: false, content: [courses.basics, foreign] } },
            { type: "event", reads: ALL },
          ],
        },
      );

      expect(page.rows.map((row) => row.id)).toEqual([courses.basics, event]);
    });

    it("searches, names ids, sorts and pages in the database", async () => {
      const found = async (query: Partial<Parameters<typeof queries.listContent>[0]>) =>
        (await queries.listContent({ page: 1, pageSize: 20, ...query }, everything)).rows.map(
          (row) => row.title,
        );

      expect(await found({ search: "KIT" })).toEqual(["Starter kit", "Unfinished kit"]);
      expect(await found({ search: "%" })).toEqual([]);
      expect(await found({ search: "_" })).toEqual([]);
      expect(await found({ ids: [downloads.kit, community, foreign] })).toEqual([
        "Spring cohort",
        "Starter kit",
      ]);
      expect(await found({ sort: "-title", pageSize: 2 })).toEqual([
        "Unfinished kit",
        "Starter kit",
      ]);
      expect(await found({ page: 4, pageSize: 3 })).toEqual(["Unfinished kit"]);
      expect(await queries.listContent({ page: 9, pageSize: 3 }, everything)).toEqual({
        rows: [],
        total: 10,
        page: 9,
        pageSize: 3,
      });
    });

    it("lists the communities the caller is a member of, as listCommunities does", async () => {
      const communities = (viewerId: string, moderates: PermissionReach) =>
        queries.listContent(
          { page: 1, pageSize: 20 },
          {
            orgId: org,
            viewerId,
            communities: { reads: NONE, moderates },
            types: [{ type: "community", reads: NONE }],
          },
        );
      const onCohort = { org: false, content: [community] };

      await grant(emma, { contentId: community });
      expect((await communities(emma, onCohort)).rows.map((row) => row.id)).toEqual([community]);
      expect((await communities(emma, NONE)).rows.map((row) => row.id)).toEqual([community]);
      expect((await communities(sarah, onCohort)).rows).toEqual([]);
      expect((await communities(emma, onCohort)).rows).toEqual(
        (
          await queries.listCommunities(
            { page: 1, pageSize: 20 },
            {
              orgId: org,
              viewerId: emma,
              communities: { reads: NONE, moderates: onCohort },
            },
          )
        ).rows.map((row) => ({
          id: row.id,
          type: "community",
          title: row.title,
          status: row.status,
        })),
      );
    });
  });
});
