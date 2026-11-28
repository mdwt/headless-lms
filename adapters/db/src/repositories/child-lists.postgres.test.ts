import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import type { LinkedFileSort } from "@headless-lms/core/types";
import { runMigrations } from "../migrate.js";
import { DrizzleAdminRepository } from "./admin.js";
import { DrizzleContentRepository } from "./content.js";
import { DrizzleMemberRepository } from "./member.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("child lists on Postgres", () => {
  let pool: pg.Pool;
  let content: DrizzleContentRepository;
  let admin: DrizzleAdminRepository;
  let member: DrizzleMemberRepository;
  const org = genId("organization");
  const course = genId("course");
  const download = genId("download");
  const event = genId("contentEvent");
  const community = genId("community");
  const modules = { first: genId("module"), second: genId("module") };
  const lessons = { intro: genId("activity"), wheel: genId("activity"), glaze: genId("activity") };
  const files = {
    workbook: genId("asset"),
    slides: genId("asset"),
    video: genId("asset"),
    pending: genId("asset"),
    percent: genId("asset"),
  };
  const links: Record<string, string> = {};
  const spaces: Record<string, string> = {};
  const day = (n: number) => `2026-11-0${n}T00:00:00.000Z`;

  async function contentItem(id: string, type: string): Promise<void> {
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, $3)", [
      org,
      id,
      type,
    ]);
  }

  async function asset(
    id: string,
    filename: string,
    size: number,
    status: "ready" | "pending" = "ready",
  ): Promise<void> {
    await pool.query(
      `insert into assets (org_id, id, key, kind, filename, content_type, size, status, uploaded_by)
       values ($1, $2, $2, 'document', $3, 'application/pdf', $4, $5, 'orm_1')`,
      [org, id, filename, size, status],
    );
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url, max: 2 });
    const db = drizzle(pool);
    content = new DrizzleContentRepository(db);
    admin = new DrizzleAdminRepository(db);
    member = new DrizzleMemberRepository(db);
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    await pool.query(
      "insert into organizations (id, name, slug, owner_id) values ($1, 'Clay Works', $1, $2)",
      [org, owner],
    );
    await contentItem(course, "course");
    await pool.query("insert into courses (org_id, id, title, slug) values ($1, $2, 'Wheel', $2)", [
      org,
      course,
    ]);
    await contentItem(download, "download");
    await pool.query(
      "insert into downloads (org_id, id, title, slug) values ($1, $2, 'Glaze Pack', $2)",
      [org, download],
    );
    await contentItem(event, "event");
    await pool.query(
      `insert into events (org_id, id, title, starts_at, ends_at, time_zone, status)
       values ($1, $2, 'Open Studio', now(), now() + interval '2 hours', 'UTC', 'published')`,
      [org, event],
    );
    await contentItem(community, "community");
    await pool.query(
      "insert into communities (org_id, id, title, slug) values ($1, $2, 'Potters', $2)",
      [org, community],
    );
    await asset(files.workbook, "workbook.pdf", 3000);
    await asset(files.slides, "slides.pdf", 1000);
    await asset(files.video, "throwing.mp4", 9000);
    await asset(files.pending, "draft.pdf", 50, "pending");
    await asset(files.percent, "100% glaze.pdf", 2000);

    for (const [seq, [key, id]] of Object.entries(modules).entries()) {
      await pool.query(
        "insert into modules (org_id, id, course_id, title, seq) values ($1, $2, $3, $4, $5)",
        [org, id, course, key, 1 - seq],
      );
    }
    const lesson = async (id: string, moduleId: string, seq: number, title: string) =>
      pool.query(
        "insert into activities (org_id, id, module_id, course_id, seq, settings) values ($1, $2, $3, $4, $5, $6)",
        [org, id, moduleId, course, seq, JSON.stringify({ title })],
      );
    await lesson(lessons.intro, modules.first, 0, "Introduction");
    await lesson(lessons.wheel, modules.second, 0, "The wheel");
    await lesson(lessons.glaze, modules.second, 1, "Glazing");
    const used = async (
      key: string,
      activityId: string,
      assetId: string,
      seq: number,
      at: string,
    ) => {
      links[key] = genId("activityAsset");
      await pool.query(
        "insert into activity_assets (org_id, id, activity_id, asset_id, seq, created_at) values ($1, $2, $3, $4, $5, $6)",
        [org, links[key], activityId, assetId, seq, at],
      );
    };
    await used("introSlides", lessons.intro, files.slides, 0, day(3));
    await used("wheelVideo", lessons.wheel, files.video, 0, day(1));
    await used("wheelWorkbook", lessons.wheel, files.workbook, 1, day(2));
    await used("glazeWorkbook", lessons.glaze, files.workbook, 0, day(4));

    const linked = async (
      table: "download_assets" | "event_assets",
      owner: string,
      assetId: string,
      seq: number,
      displayName: string | null,
      at: string,
    ) => {
      const id = genId(table === "download_assets" ? "downloadAsset" : "eventAsset");
      await pool.query(
        `insert into ${table} (org_id, id, ${table === "download_assets" ? "download_id" : "event_id"}, asset_id, seq, display_name, created_at)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [org, id, owner, assetId, seq, displayName, at],
      );
      links[`${table}:${assetId}`] = id;
    };
    await linked("download_assets", download, files.workbook, 0, null, day(2));
    await linked("download_assets", download, files.slides, 1, "Answers", day(1));
    await linked("download_assets", download, files.pending, 2, null, day(3));
    await linked("download_assets", download, files.percent, 3, null, day(4));
    await linked("event_assets", event, files.video, 0, "Recording", day(1));
    await linked("event_assets", event, files.slides, 1, null, day(2));

    for (const [seq, [name, description, at]] of [
      ["Questions", "Ask anything", day(3)],
      ["Announcements", "News from the studio", day(1)],
      ["Show and tell", "Share your pots", day(2)],
    ].entries()) {
      spaces[name!] = genId("space");
      await pool.query(
        "insert into spaces (org_id, id, community_id, name, description, seq, created_at, updated_at) values ($1, $2, $3, $4, $5, $6, $7, $7)",
        [org, spaces[name!], community, name, description, seq, at],
      );
    }
  });

  afterAll(async () => {
    await pool?.end();
  });

  describe("a download's files", () => {
    const page = { page: 1, pageSize: 20 };
    const order = async (sort?: LinkedFileSort, search?: string) =>
      (await admin.downloadFiles(org, download, { ...page, sort, search }))!.rows.map(
        (row) => row.assetId,
      );

    it("pages the ready files in their order, each with its file's name, type and size", async () => {
      const first = await admin.downloadFiles(org, download, { page: 1, pageSize: 2 });
      expect(first).toMatchObject({ total: 3, page: 1, pageSize: 2 });
      expect(first!.rows).toEqual([
        expect.objectContaining({
          assetId: files.workbook,
          downloadId: download,
          displayName: null,
          filename: "workbook.pdf",
          contentType: "application/pdf",
          size: 3000,
        }),
        expect.objectContaining({ assetId: files.slides, displayName: "Answers" }),
      ]);
      const second = await admin.downloadFiles(org, download, { page: 2, pageSize: 2 });
      expect(second!.rows.map((row) => row.assetId)).toEqual([files.percent]);
    });

    it("sorts by position, the shown name, size and date, both ways", async () => {
      expect(await order()).toEqual([files.workbook, files.slides, files.percent]);
      expect(await order("-position")).toEqual([files.percent, files.slides, files.workbook]);
      expect(await order("name")).toEqual([files.percent, files.slides, files.workbook]);
      expect(await order("-name")).toEqual([files.workbook, files.slides, files.percent]);
      expect(await order("size")).toEqual([files.slides, files.percent, files.workbook]);
      expect(await order("-createdAt")).toEqual([files.percent, files.workbook, files.slides]);
    });

    it("searches the shown name and the filename, literally", async () => {
      expect(await order(undefined, "answers")).toEqual([files.slides]);
      expect(await order(undefined, "SLIDES")).toEqual([files.slides]);
      expect(await order(undefined, "0%")).toEqual([files.percent]);
      expect(await order(undefined, "draft")).toEqual([]);
    });

    it("answers null for a download that does not exist", async () => {
      await expect(admin.downloadFiles(org, genId("download"), page)).resolves.toBeNull();
      await expect(admin.downloadFiles(genId("organization"), download, page)).resolves.toBeNull();
    });
  });

  describe("an event's files", () => {
    it("pages the files for the admin and the member read alike", async () => {
      const page = { page: 1, pageSize: 20 };
      const adminPage = await admin.eventFiles(org, event, page);
      expect(adminPage.rows.map((row) => [row.assetId, row.eventId, row.filename])).toEqual([
        [files.video, event, "throwing.mp4"],
        [files.slides, event, "slides.pdf"],
      ]);
      expect(adminPage.total).toBe(2);
      await expect(member.eventFiles(org, event, page)).resolves.toEqual(adminPage);
      const named = await member.eventFiles(org, event, { ...page, sort: "name", search: "r" });
      expect(named.rows.map((row) => row.assetId)).toEqual([files.video]);
      const largest = await admin.eventFiles(org, event, { ...page, sort: "-size", pageSize: 1 });
      expect(largest).toMatchObject({ total: 2, rows: [{ assetId: files.video }] });
      await expect(admin.eventFiles(org, genId("contentEvent"), page)).resolves.toMatchObject({
        rows: [],
        total: 0,
      });
    });
  });

  describe("the files a course's lessons use", () => {
    const page = { page: 1, pageSize: 20 };

    it("pages them in course order: module, lesson, then file", async () => {
      const all = await content.activityAssetPage(org, course, page);
      expect(all.total).toBe(4);
      expect(all.rows.map((row) => row.id)).toEqual([
        links.wheelVideo,
        links.wheelWorkbook,
        links.glazeWorkbook,
        links.introSlides,
      ]);
      const second = await content.activityAssetPage(org, course, { page: 2, pageSize: 3 });
      expect(second.rows.map((row) => row.id)).toEqual([links.introSlides]);
      expect(second.rows[0]).toEqual({
        orgId: org,
        id: links.introSlides,
        activityId: lessons.intro,
        assetId: files.slides,
        seq: 0,
        createdAt: new Date(day(3)),
        updatedAt: expect.any(Date),
      });
    });

    it("sorts by position or date both ways, and searches the lesson title", async () => {
      const ids = async (query: Partial<Parameters<typeof content.activityAssetPage>[2]>) =>
        (await content.activityAssetPage(org, course, { ...page, ...query })).rows.map(
          (row) => row.id,
        );
      expect(await ids({ sort: "-position" })).toEqual([
        links.introSlides,
        links.glazeWorkbook,
        links.wheelWorkbook,
        links.wheelVideo,
      ]);
      expect(await ids({ sort: "createdAt" })).toEqual([
        links.wheelVideo,
        links.wheelWorkbook,
        links.introSlides,
        links.glazeWorkbook,
      ]);
      expect(await ids({ search: "WHEEL" })).toEqual([links.wheelVideo, links.wheelWorkbook]);
      expect(await ids({ search: "%" })).toEqual([]);
      await expect(content.activityAssetPage(org, genId("course"), page)).resolves.toMatchObject({
        rows: [],
        total: 0,
      });
    });
  });

  describe("a community's spaces", () => {
    const page = { page: 1, pageSize: 20 };
    const names = async (query: Partial<Parameters<typeof content.listSpacePage>[2]>) =>
      (await content.listSpacePage(org, community, { ...page, ...query })).rows.map(
        (row) => row.name,
      );

    it("pages the spaces in their order, each with its topics and links", async () => {
      const first = await content.listSpacePage(org, community, { page: 1, pageSize: 2 });
      expect(first.total).toBe(3);
      expect(first.rows.map((row) => row.name)).toEqual(["Questions", "Announcements"]);
      expect(first.rows[0]).toMatchObject({ topics: [], links: [], communityId: community });
      expect(await names({ page: 2, pageSize: 2 })).toEqual(["Show and tell"]);
    });

    it("names the spaces asked for, only in the community given", async () => {
      await expect(
        content.spaceNames(org, community, [spaces.Questions!, spaces.Announcements!]),
      ).resolves.toEqual({
        [spaces.Questions!]: "Questions",
        [spaces.Announcements!]: "Announcements",
      });
      await expect(
        content.spaceNames(org, genId("community"), [spaces.Questions!]),
      ).resolves.toEqual({});
    });

    it("sorts by position, name and dates both ways, and searches name and description", async () => {
      expect(await names({ sort: "-position" })).toEqual([
        "Show and tell",
        "Announcements",
        "Questions",
      ]);
      expect(await names({ sort: "name" })).toEqual([
        "Announcements",
        "Questions",
        "Show and tell",
      ]);
      expect(await names({ sort: "-createdAt" })).toEqual([
        "Questions",
        "Show and tell",
        "Announcements",
      ]);
      expect(await names({ sort: "updatedAt" })).toEqual([
        "Announcements",
        "Show and tell",
        "Questions",
      ]);
      expect(await names({ search: "studio" })).toEqual(["Announcements"]);
      expect(await names({ search: "SHOW" })).toEqual(["Show and tell"]);
      expect(await names({ search: "_" })).toEqual([]);
      await expect(content.listSpacePage(org, genId("community"), page)).resolves.toMatchObject({
        rows: [],
        total: 0,
      });
    });
  });
});
