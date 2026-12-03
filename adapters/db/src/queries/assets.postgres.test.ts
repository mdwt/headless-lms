import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import type { AssetLinks, AssetReach, AssetScope } from "@headless-lms/core/assets";
import { assetDetailSchema, assetListItemSchema } from "@headless-lms/core/schemas";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import { genId } from "@headless-lms/core/shared/id";
import type { AssetUse, AssetsQuery } from "@headless-lms/core/types";
import { runMigrations } from "../migrate.js";
import { DrizzleAssetsQueries } from "./assets.js";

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
  const links: AssetLinks = {
    sign: async (key, saveAs) =>
      saveAs === undefined
        ? `https://storage.test/${key}`
        : `https://storage.test/${key}?as=${saveAs}`,
  };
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

  async function asset(
    orgId: string,
    id: string,
    fields: {
      filename: string;
      contentType: string;
      kind: "image" | "video" | "audio" | "document";
      source?: "library" | "member";
      size?: number;
      status?: "pending" | "ready";
      uploadedBy: string;
      contentId?: string;
      createdAt: string;
    },
  ): Promise<void> {
    await pool.query(
      `insert into assets (org_id, id, key, kind, source, filename, content_type, size, status, uploaded_by, content_id, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12)`,
      [
        orgId,
        id,
        `org/${orgId}/${fields.kind}/${id}/${fields.filename}`,
        fields.kind,
        fields.source ?? "library",
        fields.filename,
        fields.contentType,
        fields.size ?? 0,
        fields.status ?? "ready",
        fields.uploadedBy,
        fields.contentId ?? null,
        fields.createdAt,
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
        url: `https://storage.test/${key}`,
        downloadUrl: `https://storage.test/${key}?as=lesson-1.mp4`,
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
