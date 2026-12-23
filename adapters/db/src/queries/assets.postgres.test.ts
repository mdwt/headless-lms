import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { fakeAssetLinks, type AssetReach, type AssetScope } from "@headless-lms/core/assets";
import { assetDetailSchema, assetListItemSchema } from "@headless-lms/core/schemas";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import { genId } from "@headless-lms/core/shared/id";
import { createCapturingLogger } from "@headless-lms/core/shared/logger";
import type { AssetUse, AssetsQuery } from "@headless-lms/core/types";
import { runMigrations } from "../migrate.js";
import { DrizzleAssetsQueries } from "./assets.js";
import { linksWithBrokenHosts } from "./testing.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("assets queries on Postgres", () => {
  let pool: pg.Pool;
  let queries: DrizzleAssetsQueries;
  const org = genId("organization");
  const elsewhere = genId("organization");
  const sarah = genId("orgUser");
  const james = genId("orgUser");
  const emma = genId("orgUser");
  const items = {
    basics: genId("course"),
    grammar: genId("course"),
    workbook: genId("download"),
  };
  const files = {
    intro: genId("asset"),
    logo: genId("asset"),
    lesson: genId("asset"),
    pendingLesson: genId("asset"),
    grammarSheet: genId("asset"),
    workbookPdf: genId("asset"),
    emmaPhoto: genId("asset"),
    emmaDraft: genId("asset"),
    jamesNotes: genId("asset"),
  };
  const foreign = genId("asset");
  const studio = genId("organization");
  const studioFiles = {
    streamed: genId("asset"),
    stored: genId("asset"),
    encoding: genId("asset"),
    banner: genId("asset"),
    badge: genId("asset"),
    guide: genId("asset"),
    slides: genId("asset"),
    pendingImage: genId("asset"),
    portrait: genId("asset"),
  };
  const withName = (url: string, saveAs?: string) =>
    saveAs === undefined ? url : `${url}?as=${saveAs}`;
  const links = fakeAssetLinks({
    sign: async (key, saveAs) => withName(`https://storage.test/${key}`, saveAs),
    video: async ({ id, host, key }, saveAs) =>
      host === "storage"
        ? { url: withName(`https://video.test/${id}/${key}`, saveAs), delivery: "file" }
        : { url: withName(`https://${host}.test/${id}/${key}.m3u8`, saveAs), delivery: "hls" },
    videoDownload: async ({ id, host, key }, saveAs) =>
      host === "storage" ? withName(`https://saved.test/${id}/${key}`, saveAs) : null,
  });
  const lessonUse: AssetUse = {
    kind: "file",
    item: { type: "activity", id: "act_1", title: "Week 1", parentId: "crs_1" },
  };
  const uses = { assetUses: vi.fn(async (): Promise<AssetUse[]> => [lessonUse]) };
  const noReach: AssetReach[] = [
    { type: "course", everywhere: false, contentIds: [] },
    { type: "download", everywhere: false, contentIds: [] },
    { type: "community", everywhere: false, contentIds: [] },
    { type: "event", everywhere: false, contentIds: [] },
  ];
  const asSarah: AssetScope = { orgId: org, viewerId: sarah, reach: "all" };
  const asJames: AssetScope = {
    orgId: org,
    viewerId: james,
    reach: noReach.map((held) =>
      held.type === "course" ? { ...held, contentIds: [items.basics] } : held,
    ),
  };
  const asEmma: AssetScope = { orgId: org, viewerId: emma, reach: noReach };
  const asStudio: AssetScope = { orgId: studio, viewerId: sarah, reach: "all" };

  async function asset(
    orgId: string,
    id: string,
    fields: {
      filename: string;
      contentType: string;
      kind: "image" | "video" | "audio" | "document";
      source?: "library" | "member";
      size?: number;
      status?: "pending" | "processing" | "ready" | "failed";
      uploadedBy: string;
      contentId?: string;
      createdAt: string;
      key?: string;
      host?: string;
      durationSeconds?: number;
      failureReason?: string;
      processingPercent?: number;
    },
  ): Promise<void> {
    await pool.query(
      `insert into assets (org_id, id, key, kind, source, filename, content_type, size, status, uploaded_by, content_id, created_at, updated_at,
         host, duration_seconds, failure_reason, processing_percent)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12, $13, $14, $15, $16)`,
      [
        orgId,
        id,
        fields.key ?? `org/${orgId}/${fields.kind}/${id}/${fields.filename}`,
        fields.kind,
        fields.source ?? "library",
        fields.filename,
        fields.contentType,
        fields.size ?? 0,
        fields.status ?? "ready",
        fields.uploadedBy,
        fields.contentId ?? null,
        fields.createdAt,
        fields.host ?? "storage",
        fields.durationSeconds ?? null,
        fields.failureReason ?? null,
        fields.processingPercent ?? null,
      ],
    );
  }

  function list(query: Partial<AssetsQuery> = {}, scope: AssetScope = asSarah) {
    return queries.listAssets({ page: 1, pageSize: 20, ...query }, scope);
  }

  const names = async (query: Partial<AssetsQuery> = {}, scope: AssetScope = asSarah) =>
    (await list(query, scope)).rows.map((row) => row.filename);

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    queries = new DrizzleAssetsQueries(drizzle(pool), { links, uses });
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    for (const [id, name] of [
      [org, "Spanish in 90 Days"],
      [elsewhere, "Glass School"],
      [studio, "Film Studio"],
    ] as const) {
      await pool.query(
        "insert into organizations (id, name, slug, created_by) values ($1, $2, $1, $3)",
        [id, name, owner],
      );
    }
    for (const [id, type] of [
      [items.basics, "course"],
      [items.grammar, "course"],
      [items.workbook, "download"],
    ] as const) {
      await pool.query("insert into content_items (org_id, id, type) values ($1, $2, $3)", [
        org,
        id,
        type,
      ]);
    }

    await asset(org, files.intro, {
      filename: "Intro.mp4",
      contentType: "video/mp4",
      kind: "video",
      size: 5000,
      uploadedBy: sarah,
      createdAt: "2026-10-01T09:00:00Z",
    });
    await asset(org, files.logo, {
      filename: "logo.png",
      contentType: "image/png",
      kind: "image",
      size: 300,
      uploadedBy: sarah,
      createdAt: "2026-10-02T09:00:00Z",
    });
    await asset(org, files.lesson, {
      filename: "lesson-1.mp4",
      contentType: "video/mp4",
      kind: "video",
      size: 9000,
      uploadedBy: james,
      contentId: items.basics,
      createdAt: "2026-10-03T09:00:00Z",
    });
    await asset(org, files.pendingLesson, {
      filename: "lesson-2.mp4",
      contentType: "video/mp4",
      kind: "video",
      status: "pending",
      uploadedBy: james,
      contentId: items.basics,
      createdAt: "2026-10-04T09:00:00Z",
    });
    await asset(org, files.grammarSheet, {
      filename: "verbs_100%.pdf",
      contentType: "application/pdf",
      kind: "document",
      size: 700,
      uploadedBy: sarah,
      contentId: items.grammar,
      createdAt: "2026-10-05T09:00:00Z",
    });
    await asset(org, files.workbookPdf, {
      filename: "workbook.pdf",
      contentType: "application/pdf",
      kind: "document",
      size: 1200,
      uploadedBy: sarah,
      contentId: items.workbook,
      createdAt: "2026-10-06T09:00:00Z",
    });
    await asset(org, files.emmaPhoto, {
      filename: "emma.png",
      contentType: "image/png",
      kind: "image",
      source: "member",
      size: 150,
      uploadedBy: emma,
      createdAt: "2026-10-07T09:00:00Z",
    });
    await asset(org, files.emmaDraft, {
      filename: "essay.pdf",
      contentType: "application/pdf",
      kind: "document",
      source: "member",
      status: "pending",
      uploadedBy: emma,
      createdAt: "2026-10-08T09:00:00Z",
    });
    await asset(org, files.jamesNotes, {
      filename: "notes.pdf",
      contentType: "application/pdf",
      kind: "document",
      source: "member",
      size: 90,
      uploadedBy: james,
      createdAt: "2026-10-09T09:00:00Z",
    });
    await asset(elsewhere, foreign, {
      filename: "kiln.png",
      contentType: "image/png",
      kind: "image",
      uploadedBy: sarah,
      createdAt: "2026-10-10T09:00:00Z",
    });

    const video = { contentType: "video/mp4", kind: "video", uploadedBy: sarah } as const;
    const image = { contentType: "image/png", kind: "image", uploadedBy: sarah } as const;
    const pdf = { contentType: "application/pdf", kind: "document", uploadedBy: sarah } as const;
    await asset(studio, studioFiles.streamed, {
      ...video,
      filename: "streamed.mp4",
      host: "cloudflare",
      key: "uid_1",
      size: 5000,
      durationSeconds: 780,
      createdAt: "2026-11-01T09:00:00Z",
    });
    await asset(studio, studioFiles.stored, {
      ...video,
      filename: "stored.mp4",
      size: 4000,
      createdAt: "2026-11-02T09:00:00Z",
    });
    await asset(studio, studioFiles.encoding, {
      ...video,
      filename: "encoding.mp4",
      host: "cloudflare",
      key: "uid_2",
      status: "processing",
      processingPercent: 40,
      createdAt: "2026-11-03T09:00:00Z",
    });
    await asset(studio, studioFiles.banner, {
      ...image,
      filename: "banner.png",
      createdAt: "2026-11-04T09:00:00Z",
    });
    await asset(studio, studioFiles.badge, {
      ...image,
      filename: "badge.png",
      createdAt: "2026-11-05T09:00:00Z",
    });
    await asset(studio, studioFiles.guide, {
      ...pdf,
      filename: "guide.pdf",
      createdAt: "2026-11-06T09:00:00Z",
    });
    await asset(studio, studioFiles.slides, {
      ...pdf,
      filename: "slides.pdf",
      createdAt: "2026-11-07T09:00:00Z",
    });
    await asset(studio, studioFiles.pendingImage, {
      ...image,
      filename: "pending.png",
      status: "pending",
      createdAt: "2026-11-08T09:00:00Z",
    });
    await asset(studio, studioFiles.portrait, {
      ...image,
      filename: "portrait.png",
      source: "member",
      createdAt: "2026-11-09T09:00:00Z",
    });
  });

  afterAll(async () => {
    await pool?.end();
  });

  describe("listAssets", () => {
    it("lists the library to a caller who reaches all of it, newest first, with signed links", async () => {
      const page = await list();

      expect(page).toMatchObject({ total: 6, page: 1, pageSize: 20 });
      expect(page.rows.map((row) => row.id)).toEqual([
        files.workbookPdf,
        files.grammarSheet,
        files.pendingLesson,
        files.lesson,
        files.logo,
        files.intro,
      ]);
      const key = `org/${org}/video/${files.lesson}/lesson-1.mp4`;
      expect(page.rows[3]).toEqual({
        orgId: org,
        id: files.lesson,
        kind: "video",
        source: "library",
        filename: "lesson-1.mp4",
        contentType: "video/mp4",
        size: 9000,
        status: "ready",
        uploadedBy: james,
        contentId: items.basics,
        url: `https://video.test/${files.lesson}/${key}`,
        downloadUrl: `https://saved.test/${files.lesson}/${key}?as=lesson-1.mp4`,
        host: "storage",
        delivery: "file",
        durationSeconds: null,
        failureReason: null,
        processingPercent: null,
        createdAt: new Date("2026-10-03T09:00:00Z"),
        updatedAt: new Date("2026-10-03T09:00:00Z"),
      });
      expect(page.rows[2]).toMatchObject({ status: "pending", url: null, downloadUrl: null });
      for (const row of page.rows) {
        expect(row).not.toHaveProperty("key");
        expect(assetListItemSchema.parse(row)).toEqual(row);
      }
    });

    it("pages in the statement and keeps the total past the end", async () => {
      expect(await names({ page: 2, pageSize: 4 })).toEqual(["logo.png", "Intro.mp4"]);
      await expect(list({ page: 9, pageSize: 4 })).resolves.toEqual({
        rows: [],
        total: 6,
        page: 9,
        pageSize: 4,
      });
    });

    it("filters by kind, by content item and by filename", async () => {
      expect(await names({ kind: "video" })).toEqual(["lesson-2.mp4", "lesson-1.mp4", "Intro.mp4"]);
      expect(await names({ contentId: items.basics })).toEqual(["lesson-2.mp4", "lesson-1.mp4"]);
      expect(await names({ search: "LESSON" })).toEqual(["lesson-2.mp4", "lesson-1.mp4"]);
      expect(await names({ search: "100%" })).toEqual(["verbs_100%.pdf"]);
      expect(await names({ search: "_1" })).toEqual(["verbs_100%.pdf"]);
      expect(await names({ kind: "document", search: "work" })).toEqual(["workbook.pdf"]);
    });

    it("sorts by filename ignoring case, by size and by upload date", async () => {
      expect(await names({ sort: "filename" })).toEqual([
        "Intro.mp4",
        "lesson-1.mp4",
        "lesson-2.mp4",
        "logo.png",
        "verbs_100%.pdf",
        "workbook.pdf",
      ]);
      expect((await names({ sort: "-filename" }))[0]).toBe("workbook.pdf");
      expect(await names({ sort: "-size", pageSize: 3 })).toEqual([
        "lesson-1.mp4",
        "Intro.mp4",
        "workbook.pdf",
      ]);
      expect((await names({ sort: "size" }))[0]).toBe("lesson-2.mp4");
      expect((await names({ sort: "createdAt" }))[0]).toBe("Intro.mp4");
      expect((await names({ sort: "-createdAt" }))[0]).toBe("workbook.pdf");
    });

    it("lists member uploads on request, each ready one with a link to show it, none to download it", async () => {
      const page = await list({ source: "member" });

      expect(page.rows.map((row) => row.filename)).toEqual(["notes.pdf", "essay.pdf", "emma.png"]);
      expect(page.rows.map((row) => row.url)).toEqual([
        `https://storage.test/org/${org}/document/${files.jamesNotes}/notes.pdf`,
        null,
        `https://storage.test/org/${org}/image/${files.emmaPhoto}/emma.png`,
      ]);
      expect(page.rows.every((row) => row.downloadUrl === null)).toBe(true);

      const asUploader = await list({ source: "member" }, { ...asSarah, viewerId: james });
      expect(asUploader.rows).toEqual(page.rows);
    });

    it("shows a caller without the whole library only the files of the items they may write", async () => {
      expect(await names({ contentId: items.basics }, asJames)).toEqual([
        "lesson-2.mp4",
        "lesson-1.mp4",
      ]);
      expect(await names({}, asJames)).toEqual(["lesson-2.mp4", "lesson-1.mp4"]);
      expect(await names({}, asEmma)).toEqual([]);
    });

    it("reaches every item of a type the caller may write everywhere, and no other type", async () => {
      const courseWriter: AssetScope = {
        ...asEmma,
        reach: noReach.map((held) =>
          held.type === "course" ? { ...held, everywhere: true } : held,
        ),
      };

      expect(await names({}, courseWriter)).toEqual([
        "verbs_100%.pdf",
        "lesson-2.mp4",
        "lesson-1.mp4",
      ]);
      expect(await names({ contentId: items.grammar }, courseWriter)).toEqual(["verbs_100%.pdf"]);
      await expect(names({ contentId: items.workbook }, courseWriter)).rejects.toThrow(
        NotFoundError,
      );
    });

    it("answers not found for the files of an item the caller may not write, whatever its type", async () => {
      await expect(names({ contentId: items.grammar }, asJames)).rejects.toThrow(NotFoundError);
      await expect(names({ contentId: items.workbook }, asJames)).rejects.toThrow(NotFoundError);
      await expect(names({ contentId: genId("course") }, asJames)).rejects.toThrow(NotFoundError);
      await expect(names({ contentId: items.basics }, asEmma)).rejects.toThrow(NotFoundError);
    });

    it("keeps to the organization of the scope", async () => {
      const page = await queries.listAssets(
        { page: 1, pageSize: 20 },
        { orgId: elsewhere, viewerId: sarah, reach: "all" },
      );

      expect(page.rows.map((row) => row.id)).toEqual([foreign]);
    });
  });

  describe("getAsset", () => {
    it("reads one asset in the shape of a list row", async () => {
      const page = await list({ contentId: items.basics, sort: "createdAt" });
      const found = await queries.getAsset(files.lesson, asSarah);

      expect(found).toEqual(page.rows[0]);
      expect(assetDetailSchema.parse(found)).toEqual(found);
    });

    it("reads a member upload with its link for its uploader and for staff", async () => {
      const own = await queries.getAsset(files.emmaPhoto, asEmma);
      const staff = await queries.getAsset(files.emmaPhoto, asSarah);

      expect(own).toMatchObject({
        id: files.emmaPhoto,
        source: "member",
        contentId: null,
        url: `https://storage.test/org/${org}/image/${files.emmaPhoto}/emma.png`,
        downloadUrl: null,
      });
      expect(staff).toEqual(own);
      expect(await queries.getAsset(files.emmaDraft, asEmma)).toMatchObject({
        status: "pending",
        url: null,
      });
    });

    it("reads a file of an item the caller may write", async () => {
      expect(await queries.getAsset(files.lesson, asJames)).toMatchObject({ id: files.lesson });
    });

    it("answers not found for what the caller cannot see", async () => {
      await expect(queries.getAsset(files.logo, asJames)).rejects.toThrow(NotFoundError);
      await expect(queries.getAsset(files.grammarSheet, asJames)).rejects.toThrow(NotFoundError);
      await expect(queries.getAsset(files.emmaPhoto, asJames)).rejects.toThrow(NotFoundError);
      await expect(queries.getAsset(files.lesson, asEmma)).rejects.toThrow(NotFoundError);
      await expect(queries.getAsset("ast_missing", asSarah)).rejects.toThrow(NotFoundError);
      await expect(queries.getAsset(foreign, asSarah)).rejects.toThrow(NotFoundError);
    });

    it("never shows another person's upload through a content write permission", async () => {
      const upload = genId("asset");
      await asset(org, upload, {
        filename: "homework.pdf",
        contentType: "application/pdf",
        kind: "document",
        source: "member",
        size: 80,
        uploadedBy: emma,
        contentId: items.basics,
        createdAt: "2026-10-11T09:00:00Z",
      });
      try {
        await expect(queries.getAsset(upload, asJames)).rejects.toThrow(NotFoundError);
        expect(await names({ source: "member", contentId: items.basics }, asJames)).toEqual([]);
        expect(await queries.getAsset(upload, asEmma)).toMatchObject({ id: upload });
      } finally {
        await pool.query("delete from assets where org_id = $1 and id = $2", [org, upload]);
      }
    });
  });

  describe("the video host of a file", () => {
    const studioRow = async (id: string) =>
      (await list({}, asStudio)).rows.find((row) => row.id === id);

    it("a ready video on a streaming host carries its playback link, hls and no download link", async () => {
      expect(await studioRow(studioFiles.streamed)).toMatchObject({
        status: "ready",
        host: "cloudflare",
        url: `https://cloudflare.test/${studioFiles.streamed}/uid_1.m3u8`,
        delivery: "hls",
        downloadUrl: null,
        durationSeconds: 780,
        failureReason: null,
        processingPercent: null,
      });
    });

    it("a ready video on the storage host carries a file link and a download link", async () => {
      const key = `org/${studio}/video/${studioFiles.stored}/stored.mp4`;

      expect(await studioRow(studioFiles.stored)).toMatchObject({
        host: "storage",
        url: `https://video.test/${studioFiles.stored}/${key}`,
        delivery: "file",
        downloadUrl: `https://saved.test/${studioFiles.stored}/${key}?as=stored.mp4`,
        durationSeconds: null,
      });
    });

    it("a processing video carries its percent and no link", async () => {
      expect(await studioRow(studioFiles.encoding)).toMatchObject({
        status: "processing",
        host: "cloudflare",
        url: null,
        delivery: null,
        downloadUrl: null,
        processingPercent: 40,
      });
    });

    it("a failed video carries its reason and no link", async () => {
      const failed = genId("asset");
      await asset(studio, failed, {
        filename: "failed.mp4",
        contentType: "video/mp4",
        kind: "video",
        host: "cloudflare",
        key: "uid_3",
        status: "failed",
        failureReason: "too long",
        uploadedBy: sarah,
        createdAt: "2026-11-10T09:00:00Z",
      });
      try {
        expect(await studioRow(failed)).toMatchObject({
          status: "failed",
          failureReason: "too long",
          url: null,
          delivery: null,
          downloadUrl: null,
        });
      } finally {
        await pool.query("delete from assets where org_id = $1 and id = $2", [studio, failed]);
      }
    });

    it("a file that is not a video is a file", async () => {
      const key = `org/${studio}/image/${studioFiles.banner}/banner.png`;

      expect(await studioRow(studioFiles.banner)).toMatchObject({
        host: "storage",
        url: `https://storage.test/${key}`,
        delivery: "file",
        downloadUrl: `https://storage.test/${key}?as=banner.png`,
      });
    });

    it("downloadable=true lists the files that have a download link", async () => {
      const page = await list({ downloadable: true }, asStudio);

      expect(page.rows.map((row) => row.filename)).toEqual([
        "slides.pdf",
        "guide.pdf",
        "badge.png",
        "banner.png",
        "stored.mp4",
      ]);
      expect(page.rows.every((row) => row.downloadUrl !== null)).toBe(true);
      const all = await list({}, asStudio);
      expect(page.rows).toEqual(all.rows.filter((row) => row.downloadUrl !== null));
      expect(await names({ downloadable: true, kind: "video" }, asStudio)).toEqual(["stored.mp4"]);
      expect(await names({ downloadable: true, source: "member" }, asStudio)).toEqual([]);
    });

    it("downloadable=true keeps pages and totals right", async () => {
      const pages = await Promise.all(
        [1, 2, 3].map((page) => list({ downloadable: true, page, pageSize: 2 }, asStudio)),
      );

      expect(pages.map((page) => [page.total, page.rows.length])).toEqual([
        [5, 2],
        [5, 2],
        [5, 1],
      ]);
      const listed = pages.flatMap((page) => page.rows.map((row) => row.id));
      expect(new Set(listed).size).toBe(5);
    });

    describe("the delivery filter", () => {
      const kept = genId("asset");
      const clip = genId("asset");
      let reads: DrizzleAssetsQueries;
      const listed = (query: Partial<AssetsQuery>) =>
        reads.listAssets({ page: 1, pageSize: 20, ...query }, asStudio);
      const filenames = async (query: Partial<AssetsQuery>) =>
        (await listed(query)).rows.map((row) => row.filename);

      beforeAll(async () => {
        reads = new DrizzleAssetsQueries(drizzle(pool), {
          links: { ...links, downloadableHosts: () => ["storage", "mediaconvert"] },
          uses: { assetUses: async () => [] },
        });
        const video = { contentType: "video/mp4", kind: "video", uploadedBy: sarah } as const;
        await asset(studio, kept, {
          ...video,
          filename: "kept.mp4",
          host: "mediaconvert",
          key: "uid_4",
          createdAt: "2026-11-11T09:00:00Z",
        });
        await asset(studio, clip, {
          ...video,
          filename: "clip.mp4",
          source: "member",
          createdAt: "2026-11-12T09:00:00Z",
        });
      });

      afterAll(async () => {
        await pool.query("delete from assets where org_id = $1 and id = any($2)", [
          studio,
          [kept, clip],
        ]);
      });

      it("delivery=file lists every file but the library videos on a video host", async () => {
        expect(await filenames({ delivery: "file" })).toEqual([
          "pending.png",
          "slides.pdf",
          "guide.pdf",
          "badge.png",
          "banner.png",
          "stored.mp4",
        ]);
        expect(await filenames({ delivery: "file", kind: "video" })).toEqual(["stored.mp4"]);
        expect(await filenames({ delivery: "file", source: "member" })).toEqual([
          "clip.mp4",
          "portrait.png",
        ]);
      });

      it("delivery=hls lists the library videos on a video host", async () => {
        expect(await filenames({ delivery: "hls" })).toEqual([
          "kept.mp4",
          "encoding.mp4",
          "streamed.mp4",
        ]);
        expect(await filenames({ delivery: "hls", kind: "image" })).toEqual([]);
        expect(await filenames({ delivery: "hls", source: "member" })).toEqual([]);
      });

      it("agrees with the delivery of every row that has a link", async () => {
        const all = (await listed({})).rows.filter((row) => row.delivery !== null);
        const linked = async (delivery: "file" | "hls") =>
          (await listed({ delivery })).rows.filter((row) => row.delivery !== null);

        expect(await linked("file")).toEqual(all.filter((row) => row.delivery === "file"));
        expect(await linked("hls")).toEqual(all.filter((row) => row.delivery === "hls"));
      });

      it("combines with downloadable=true", async () => {
        expect(await filenames({ downloadable: true })).toContain("kept.mp4");
        expect(await filenames({ downloadable: true, delivery: "file" })).toEqual([
          "slides.pdf",
          "guide.pdf",
          "badge.png",
          "banner.png",
          "stored.mp4",
        ]);
        expect(await filenames({ downloadable: true, delivery: "hls" })).toEqual(["kept.mp4"]);
      });

      it("keeps pages and totals right", async () => {
        const pages = await Promise.all(
          [1, 2, 3].map((page) =>
            listed({ downloadable: true, delivery: "file", page, pageSize: 2 }),
          ),
        );

        expect(pages.map((page) => [page.total, page.rows.length])).toEqual([
          [5, 2],
          [5, 2],
          [5, 1],
        ]);
        expect(new Set(pages.flatMap((page) => page.rows.map((row) => row.id))).size).toBe(5);
      });
    });

    it("getAsset returns the same fields as the list", async () => {
      for (const id of [studioFiles.streamed, studioFiles.encoding, studioFiles.banner]) {
        const found = await queries.getAsset(id, asStudio);

        expect(found).toEqual(await studioRow(id));
        expect(assetDetailSchema.parse(found)).toEqual(found);
      }
    });
  });

  describe("a ready video whose link cannot be signed", () => {
    it.each([
      ["is not wired", "unwired"],
      ["throws when it signs", "throwing"],
    ])("is listed and read without links when its host %s", async (_case, host) => {
      const contentId = genId("course");
      const playable = genId("asset");
      const broken = genId("asset");
      const { logger, entries } = createCapturingLogger();
      const reads = new DrizzleAssetsQueries(drizzle(pool), {
        links: linksWithBrokenHosts(logger),
        uses,
      });
      await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'course')", [
        studio,
        contentId,
      ]);
      const video = {
        contentType: "video/mp4",
        kind: "video",
        size: 5000,
        uploadedBy: sarah,
        contentId,
      } as const;
      await asset(studio, playable, {
        ...video,
        filename: "playable.mp4",
        host: "cloudflare",
        key: "uid_9",
        createdAt: "2026-12-01T09:00:00Z",
      });
      await asset(studio, broken, {
        ...video,
        filename: "broken.mp4",
        host,
        key: "ref_9",
        durationSeconds: 780,
        createdAt: "2026-12-02T09:00:00Z",
      });
      const logged = {
        level: "error",
        msg: expect.any(String),
        meta: expect.objectContaining({ assetId: broken, host }),
      };
      try {
        const page = await reads.listAssets({ page: 1, pageSize: 20, contentId }, asStudio);

        expect(page.total).toBe(2);
        expect(page.rows[0]).toEqual({
          orgId: studio,
          id: broken,
          kind: "video",
          source: "library",
          filename: "broken.mp4",
          contentType: "video/mp4",
          size: 5000,
          status: "ready",
          uploadedBy: sarah,
          contentId,
          host,
          url: null,
          delivery: null,
          downloadUrl: null,
          durationSeconds: 780,
          failureReason: null,
          processingPercent: null,
          createdAt: new Date("2026-12-02T09:00:00Z"),
          updatedAt: new Date("2026-12-02T09:00:00Z"),
        });
        expect(page.rows[1]).toMatchObject({
          id: playable,
          url: "https://cloudflare.test/uid_9",
          delivery: "hls",
        });
        expect(entries).toEqual([logged]);

        entries.length = 0;
        const found = await reads.getAsset(broken, asStudio);
        expect(found).toEqual(page.rows[0]);
        expect(assetDetailSchema.parse(found)).toEqual(found);
        expect(entries).toEqual([logged]);
      } finally {
        await pool.query("delete from assets where org_id = $1 and id = any($2)", [
          studio,
          [playable, broken],
        ]);
        await pool.query("delete from content_items where org_id = $1 and id = $2", [
          studio,
          contentId,
        ]);
      }
    });
  });

  describe("listAssetUses", () => {
    it("lists the uses of a file to whoever may read it", async () => {
      expect(await queries.listAssetUses(files.lesson, asSarah)).toEqual([lessonUse]);
      expect(await queries.listAssetUses(files.lesson, asJames)).toEqual([lessonUse]);
      expect(await queries.listAssetUses(files.emmaPhoto, asEmma)).toEqual([lessonUse]);
      expect(uses.assetUses).toHaveBeenCalledWith(org, files.lesson);
    });

    it("answers not found for what the caller cannot see", async () => {
      uses.assetUses.mockClear();
      await expect(queries.listAssetUses(files.logo, asJames)).rejects.toThrow(NotFoundError);
      await expect(queries.listAssetUses(files.emmaPhoto, asJames)).rejects.toThrow(NotFoundError);
      await expect(queries.listAssetUses(files.lesson, asEmma)).rejects.toThrow(NotFoundError);
      await expect(queries.listAssetUses(foreign, asSarah)).rejects.toThrow(NotFoundError);
      expect(uses.assetUses).not.toHaveBeenCalled();
    });
  });
});
