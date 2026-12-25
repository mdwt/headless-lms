import { afterAll, beforeAll, describe, it, expect } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { ConflictError } from "@headless-lms/core/shared/errors";
import { genId, prefixId } from "@headless-lms/core/shared/id";
import { AssetsServiceImpl, type AssetUsageReport } from "@headless-lms/core/assets";
import type { Asset, ObjectStorage, VideoHost } from "@headless-lms/core/types";
import { runMigrations } from "../migrate.js";
import { DrizzleUnitOfWork } from "../unit-of-work.js";
import { DrizzleAssetsRepository } from "./assets.js";
import { DrizzleOutboxAppender } from "./outbox.js";

const url = process.env.TEST_DATABASE_URL;

type Statement = { text: string; params: unknown[] };

function repoWith(fail?: { code: string }) {
  const statements: Statement[] = [];
  const client = {
    async query(config: string | { text: string }, params: unknown[] = []) {
      const text = typeof config === "string" ? config : config.text;
      statements.push({ text, params });
      if (fail) {
        throw Object.assign(new Error("violates foreign key constraint"), fail);
      }
      return { rows: [], rowCount: 0 };
    },
  };
  const db = drizzle({ client: client as never });
  return { repo: new DrizzleAssetsRepository(db), statements };
}

describe("DrizzleAssetsRepository", () => {
  it("turns a delete the references refuse into a conflict", async () => {
    const { repo } = repoWith({ code: "23503" });
    await expect(repo.delete("org1", "ast_1")).rejects.toBeInstanceOf(ConflictError);
    await expect(repo.delete("org1", "ast_1")).rejects.toThrow("This file is still in use");
  });

  it("deletes inside the org", async () => {
    const { repo, statements } = repoWith();
    expect(await repo.delete("org1", "ast_1")).toBeNull();
    expect(statements[0]?.text).toMatch(/^delete from "assets" where \("assets"."org_id" = \$1/);
    expect(statements[0]?.params).toEqual(["org1", "ast_1"]);
  });

  it("marks only a pending asset ready", async () => {
    const { repo, statements } = repoWith();
    expect(
      await repo.markReady("org1", "ast_1", {
        key: "org/org1/image/ast_1/me.png",
        kind: "image",
        size: 10,
        contentType: "image/png",
      }),
    ).toBeNull();
    expect(statements[0]?.text).toContain('"assets"."status" = $');
    expect(statements[0]?.params).toContain("pending");
  });

  it("answers which storage keys an asset row of the org holds", async () => {
    const { repo, statements } = repoWith();
    expect(await repo.heldKeys("org1", [])).toEqual([]);
    expect(statements).toEqual([]);
    expect(await repo.heldKeys("org1", ["org/org1/uploads/a/x.png"])).toEqual([]);
    expect(statements[0]?.text).toMatch(
      /^select "key" from "assets" where \("assets"."org_id" = \$1 and "assets"."key" in \(\$2\)\)/,
    );
    expect(statements[0]?.params).toEqual(["org1", "org/org1/uploads/a/x.png"]);
  });
});

describe.skipIf(!url)("DrizzleAssetsRepository on Postgres", () => {
  let pool: pg.Pool;
  let repo: DrizzleAssetsRepository;
  const org = genId("organization");

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    repo = new DrizzleAssetsRepository(drizzle(pool));
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    await pool.query(
      "insert into organizations (id, name, slug, created_by) values ($1, 'Spanish in 90 Days', $1, $2)",
      [org, owner],
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("insert and findById round-trip the host and the video columns", async () => {
    const asset: Asset = {
      orgId: org,
      id: genId("asset"),
      key: "uid_1",
      kind: "video",
      source: "library",
      filename: "lesson-1.mp4",
      contentType: "video/mp4",
      size: 1503238553,
      status: "processing",
      uploadedBy: genId("orgUser"),
      contentId: null,
      host: "cloudflare",
      durationSeconds: null,
      failureReason: null,
      processingPercent: 40,
      uploadExpiresAt: new Date("2026-12-23T18:00:00Z"),
      checkedAt: null,
      createdAt: new Date("2026-12-23T12:00:00Z"),
      updatedAt: new Date("2026-12-23T12:00:00Z"),
    };

    const inserted = await repo.insert(org, asset);

    expect(inserted).toEqual({ ...asset, updatedAt: expect.any(Date) });
    expect(await repo.findById(org, asset.id)).toEqual(inserted);
  });

  it("a row written without a host is on storage", async () => {
    const id = genId("asset");
    await pool.query(
      `insert into assets (org_id, id, key, kind, filename, content_type, uploaded_by)
       values ($1, $2, $3, 'image', 'logo.png', 'image/png', $4)`,
      [org, id, `org/${org}/image/${id}/logo.png`, genId("orgUser")],
    );

    expect(await repo.findById(org, id)).toMatchObject({
      id,
      host: "storage",
      durationSeconds: null,
      failureReason: null,
      processingPercent: null,
      uploadExpiresAt: null,
      checkedAt: null,
    });
  });

  it("hostCounts counts the assets of every org per host", async () => {
    const otherOrg = genId("organization");
    await pool.query(
      `insert into organizations (id, name, slug, created_by)
       select $1, 'French in 90 Days', $1, created_by from organizations where id = $2`,
      [otherOrg, org],
    );
    const files = prefixId("storage");
    const mux = prefixId("mux");
    for (const [orgId, host] of [
      [org, files],
      [org, files],
      [otherOrg, files],
      [otherOrg, mux],
    ]) {
      const id = genId("asset");
      await pool.query(
        `insert into assets (org_id, id, key, kind, filename, content_type, uploaded_by, host)
         values ($1, $2, $2, 'video', 'lesson-1.mp4', 'video/mp4', $3, $4)`,
        [orgId, id, genId("orgUser"), host],
      );
    }

    const counts = (await repo.hostCounts()).filter(({ host }) => [files, mux].includes(host));

    expect(counts).toHaveLength(2);
    expect(counts).toEqual(
      expect.arrayContaining([
        { host: mux, count: 1 },
        { host: files, count: 3 },
      ]),
    );
  });

  describe("refreshing videos", () => {
    const NOW = new Date("2026-12-23T12:00:00Z");
    const MINUTE = 60;
    const otherOrg = genId("organization");
    const ago = (seconds: number) => new Date(NOW.getTime() - seconds * 1000);

    beforeAll(async () => {
      await pool.query(
        `insert into organizations (id, name, slug, created_by)
         select $1, 'Italian in 90 Days', $1, created_by from organizations where id = $2`,
        [otherOrg, org],
      );
    });

    function video(over: Partial<Asset> = {}): Promise<Asset> {
      const id = genId("asset");
      return repo.insert(over.orgId ?? org, {
        orgId: org,
        id,
        key: `uid_${id}`,
        kind: "video",
        source: "library",
        filename: "lesson-1.mp4",
        contentType: "video/mp4",
        size: 1503238553,
        status: "pending",
        uploadedBy: genId("orgUser"),
        contentId: null,
        host: "cloudflare",
        durationSeconds: null,
        failureReason: null,
        processingPercent: null,
        uploadExpiresAt: null,
        checkedAt: null,
        createdAt: NOW,
        updatedAt: NOW,
        ...over,
      });
    }

    it("delete returns the row it deleted, once", async () => {
      const row = await video({ status: "processing" });
      await repo.replaceKey(org, row.id, "asset:a1:p1");

      expect(await repo.delete(otherOrg, row.id)).toBeNull();
      expect(await repo.delete(org, row.id)).toMatchObject({ id: row.id, key: "asset:a1:p1" });
      expect(await repo.delete(org, row.id)).toBeNull();
    });

    it("markChecked stamps the check and leaves updated_at alone", async () => {
      const row = await video();

      await repo.markChecked(org, row.id, NOW);

      expect(await repo.findById(org, row.id)).toEqual({ ...row, checkedAt: NOW });
    });

    it("startProcessing moves a pending video once", async () => {
      const row = await video();
      const patch = { key: "asset:a1:p1", percent: 12 };

      expect(await repo.startProcessing(otherOrg, row.id, patch)).toBeNull();
      const moved = await repo.startProcessing(org, row.id, patch);
      expect(moved).toEqual({
        ...row,
        status: "processing",
        key: "asset:a1:p1",
        processingPercent: 12,
        updatedAt: expect.any(Date),
      });
      expect(await repo.startProcessing(org, row.id, { key: "late", percent: 90 })).toBeNull();
      expect(await repo.findById(org, row.id)).toEqual(moved);
    });

    it("raisePercent saves only a higher percent", async () => {
      const row = await video({ status: "processing", processingPercent: 12 });
      const unmeasured = await video({ status: "processing" });
      const ready = await video({ status: "ready" });

      expect(await repo.raisePercent(org, row.id, 40)).toMatchObject({
        id: row.id,
        processingPercent: 40,
      });
      expect(await repo.raisePercent(org, row.id, 40)).toBeNull();
      expect(await repo.raisePercent(org, row.id, 30)).toBeNull();
      expect(await repo.raisePercent(org, unmeasured.id, 0)).toMatchObject({
        processingPercent: 0,
      });
      expect(await repo.raisePercent(org, ready.id, 50)).toBeNull();
    });

    it("markVideoReady moves a pending or processing video once and clears the percent", async () => {
      const patch = {
        key: "asset:a1:p1",
        size: 1400000000,
        contentType: "video/quicktime",
        durationSeconds: 780.5,
      };
      for (const status of ["pending", "processing"] as const) {
        const row = await video({ status, processingPercent: 90 });

        expect(await repo.markVideoReady(org, row.id, patch)).toEqual({
          ...row,
          ...patch,
          status: "ready",
          processingPercent: null,
          updatedAt: expect.any(Date),
        });
        expect(await repo.markVideoReady(org, row.id, patch)).toBeNull();
      }
      const failed = await video({ status: "failed" });
      expect(await repo.markVideoReady(org, failed.id, patch)).toBeNull();
    });

    it("markFailed moves a ready video only when asked", async () => {
      for (const status of ["pending", "processing"] as const) {
        const row = await video({ status, processingPercent: 5 });
        expect(await repo.markFailed(org, row.id, "too long", false)).toMatchObject({
          status: "failed",
          failureReason: "too long",
          processingPercent: null,
        });
        expect(await repo.markFailed(org, row.id, "again", true)).toBeNull();
      }
      const ready = await video({ status: "ready" });
      expect(await repo.markFailed(org, ready.id, "gone", false)).toBeNull();
      expect(await repo.markFailed(org, ready.id, "gone", true)).toMatchObject({
        id: ready.id,
        status: "failed",
        failureReason: "gone",
      });
    });

    it("expireUpload fails only a pending video", async () => {
      const row = await video();
      expect(await repo.expireUpload(otherOrg, row.id, "ran out")).toBeNull();
      expect(await repo.expireUpload(org, row.id, "ran out")).toEqual({
        ...row,
        status: "failed",
        failureReason: "ran out",
        updatedAt: expect.any(Date),
      });
      expect(await repo.expireUpload(org, row.id, "ran out")).toBeNull();
      for (const status of ["processing", "ready"] as const) {
        const moved = await video({ status });
        expect(await repo.expireUpload(org, moved.id, "ran out")).toBeNull();
        expect(await repo.findById(org, moved.id)).toEqual(moved);
      }
    });

    it("replaceKey leaves a ready video alone", async () => {
      for (const [status, key] of [
        ["pending", "asset:a1:p1"],
        ["processing", "asset:a1:p1"],
        ["ready", "upload:up_1"],
        ["failed", "upload:up_1"],
      ] as const) {
        const row = await video({ status, key: "upload:up_1" });
        await repo.replaceKey(org, row.id, "asset:a1:p1");
        expect(await repo.findById(org, row.id)).toMatchObject({ status, key });
      }
    });

    it("dueVideos returns the hosted videos that are due, least recently checked first", async () => {
      const host = prefixId("cloudflare");
      const added: string[] = [];
      const add = async (over: Partial<Asset>) => {
        const { id } = await video({ host, ...over });
        added.push(id);
        return id;
      };
      const recent = { status: "processing", createdAt: ago(10 * MINUTE) } as const;
      const old = { status: "processing", createdAt: ago(40 * MINUTE) } as const;
      const checked61s = await add({ ...recent, checkedAt: ago(61) });
      const checked60s = await add({ ...recent, checkedAt: ago(60) });
      await add({ ...recent, checkedAt: ago(30) });
      const checked6m = await add({ ...old, orgId: otherOrg, checkedAt: ago(6 * MINUTE) });
      await add({ ...old, checkedAt: ago(4 * MINUTE) });
      const pending16m = await add({ createdAt: ago(16 * MINUTE) });
      await add({ createdAt: ago(5 * MINUTE) });
      await add({ createdAt: ago(60 * MINUTE), checkedAt: ago(14 * MINUTE) });
      await add({ status: "ready", createdAt: ago(60 * MINUTE) });
      await add({ status: "failed", createdAt: ago(60 * MINUTE) });

      const due = (await repo.dueVideos(NOW, 1_000_000, "storage")).filter(({ id }) =>
        added.includes(id),
      );

      expect(due).toEqual([
        { orgId: org, id: pending16m, host },
        { orgId: otherOrg, id: checked6m, host },
        { orgId: org, id: checked61s, host },
        { orgId: org, id: checked60s, host },
      ]);
    });

    it("dueVideos skips the storage host", async () => {
      const stored = await video({ host: "storage", createdAt: ago(60 * MINUTE) });
      const hosted = await video({ host: prefixId("mux"), createdAt: ago(60 * MINUTE) });

      const due = (await repo.dueVideos(NOW, 1_000_000, "storage")).map(({ id }) => id);

      expect(due).toContain(hosted.id);
      expect(due).not.toContain(stored.id);
    });

    it("dueVideos stops at the cap for each host", async () => {
      const cloudflare = prefixId("cloudflare");
      const mux = prefixId("mux");
      const rows = [
        await video({ host: cloudflare, createdAt: ago(20 * MINUTE) }),
        await video({ host: cloudflare, createdAt: ago(40 * MINUTE) }),
        await video({ host: cloudflare, createdAt: ago(30 * MINUTE) }),
        await video({ host: mux, createdAt: ago(16 * MINUTE) }),
      ];
      const added = rows.map(({ id }) => id);

      const due = (await repo.dueVideos(NOW, 2, "storage")).filter(({ id }) => added.includes(id));

      expect(due.map(({ id }) => id)).toEqual([added[1], added[2], added[3]]);
    });

    async function planOf({ text, params }: Statement): Promise<string> {
      const client = await pool.connect();
      try {
        await client.query("begin");
        await client.query("set local enable_seqscan = off");
        const plan = await client.query(`explain ${text}`, params);
        return JSON.stringify(plan.rows);
      } finally {
        await client.query("rollback");
        client.release();
      }
    }

    it("dueVideos reads the refresh index", async () => {
      const { repo: recorder, statements } = repoWith();
      await recorder.dueVideos(NOW, 100, "storage");
      expect(statements).toHaveLength(1);
      expect(await planOf(statements[0]!)).toContain("assets_video_refresh_idx");
    });

    it("libraryVideos names the host and key of every library video of the org, in one order", async () => {
      const emptied = genId("organization");
      await pool.query(
        `insert into organizations (id, name, slug, created_by)
         select $1, 'French in 90 Days', $1, created_by from organizations where id = $2`,
        [emptied, org],
      );
      const orgId = emptied;
      const id = genId("asset");
      const third = await video({ orgId, id: `${id}3`, status: "pending" });
      const first = await video({ orgId, id: `${id}1`, status: "failed", host: "mux" });
      const second = await video({ orgId, id: `${id}2`, status: "ready", host: "storage" });
      await video({ orgId, host: "storage", source: "member" });
      await video({ orgId, host: "storage", kind: "image", contentType: "image/png" });
      await video({ orgId: otherOrg });

      expect(await repo.libraryVideos(orgId)).toEqual(
        [first, second, third].map(({ host, key }) => ({ host, key })),
      );
    });

    it("findByHostKey finds the asset of any org by host and key", async () => {
      const key = prefixId("upload");
      const row = await video({ orgId: otherOrg, host: "mux", key });

      expect(await repo.findByHostKey("mux", key)).toEqual(row);
      expect(await repo.findByHostKey("cloudflare", key)).toBeNull();
    });

    it("findByHostKey answers the oldest asset when two hold one host and key", async () => {
      const key = prefixId("upload");
      await video({ host: "mux", key, createdAt: ago(5 * MINUTE) });
      const oldest = await video({ orgId: otherOrg, host: "mux", key, createdAt: ago(9 * MINUTE) });
      await video({ host: "mux", key, createdAt: ago(7 * MINUTE) });

      expect((await repo.findByHostKey("mux", key))?.id).toBe(oldest.id);
    });

    it("findByHostKey reads the host and key index", async () => {
      const { repo: recorder, statements } = repoWith();
      await recorder.findByHostKey("mux", "upload:up_1");
      expect(statements).toHaveLength(1);
      expect(await planOf(statements[0]!)).toContain("assets_video_host_key_idx");
    });

    describe("usage", () => {
      function report(over: Partial<AssetUsageReport> = {}): AssetUsageReport {
        return {
          orgId: org,
          host: prefixId("cloudflare"),
          day: "2026-12-23",
          videos: 1,
          storedSeconds: 780.5,
          storedBytes: 1503238553,
          provider: { deliveredSeconds: 600, storedSeconds: 0, storedBytes: null },
          providerRead: true,
          ...over,
        };
      }

      async function saved(host: string) {
        const { rows } = await pool.query(
          `select org_id, day::text, videos, stored_seconds, stored_bytes::text,
             provider_delivered_seconds, provider_stored_seconds, provider_stored_bytes
           from asset_usage_reports where host = $1 order by org_id, day`,
          [host],
        );
        return rows;
      }

      it("videoUsageByOrg sums the ready library videos of each org on one host", async () => {
        const host = prefixId("cloudflare");
        const ready = { host, status: "ready", size: 3_000_000_000 } as const;
        await video({ ...ready, durationSeconds: 780.5 });
        await video({ ...ready, durationSeconds: 60 });
        await video({ ...ready, orgId: otherOrg, durationSeconds: null });
        await video({ ...ready, status: "processing", durationSeconds: 60 });
        await video({ ...ready, status: "failed", durationSeconds: 60 });
        await video({ ...ready, kind: "image", durationSeconds: 60 });
        await video({ ...ready, source: "member", durationSeconds: 60 });
        await video({ ...ready, host: prefixId("mux"), durationSeconds: 60 });

        const usage = await repo.videoUsageByOrg(host, "2026-12-23");

        expect(usage).toHaveLength(2);
        expect(usage).toEqual(
          expect.arrayContaining([
            { orgId: org, videos: 2, storedSeconds: 840.5, storedBytes: 6_000_000_000 },
            { orgId: otherOrg, videos: 1, storedSeconds: 0, storedBytes: 3_000_000_000 },
          ]),
        );
      });

      const noVideo = { orgId: org, videos: 0, storedSeconds: 0, storedBytes: 0 };
      const undelivered = { deliveredSeconds: null, storedSeconds: null, storedBytes: null };

      it("videoUsageByOrg lists an org without a video while either of its two last reports shows one", async () => {
        const first = report({ day: "2026-12-21", provider: undelivered });
        await repo.insertUsageReport(first);

        expect(await repo.videoUsageByOrg(first.host, "2026-12-22")).toEqual([noVideo]);
        expect(await repo.videoUsageByOrg(first.host, "2026-12-23")).toEqual([noVideo]);
        expect(await repo.videoUsageByOrg(first.host, "2026-12-24")).toEqual([]);
        expect(await repo.videoUsageByOrg(prefixId("mux"), "2026-12-22")).toEqual([]);
      });

      it("videoUsageByOrg lists the last morning of an org after a report with no video", async () => {
        const first = report({ day: "2026-12-21", provider: undelivered });
        await repo.insertUsageReport(first);
        await repo.insertUsageReport({ ...first, ...noVideo, day: "2026-12-22" });

        expect(await repo.videoUsageByOrg(first.host, "2026-12-23")).toEqual([noVideo]);
      });

      it("videoUsageByOrg does not list an org whose two last reports show no video", async () => {
        const host = prefixId("cloudflare");
        const save = (day: string, deliveredSeconds: number | null) =>
          repo.insertUsageReport({
            ...noVideo,
            host,
            day,
            provider: { deliveredSeconds, storedSeconds: 60, storedBytes: 9 },
            providerRead: true,
          });

        await save("2026-12-21", 600);
        await save("2026-12-22", null);
        expect(await repo.videoUsageByOrg(host, "2026-12-23")).toEqual([]);
        await save("2026-12-23", 0);
        expect(await repo.videoUsageByOrg(host, "2026-12-24")).toEqual([]);
      });

      it("videoUsageByOrg lists an org with delivered seconds in its last report and no video", async () => {
        const last = report({
          ...noVideo,
          day: "2026-12-31",
          provider: { ...undelivered, deliveredSeconds: 0.5 },
        });
        await repo.insertUsageReport(last);

        expect(await repo.videoUsageByOrg(last.host, "2027-01-01")).toEqual([noVideo]);
      });

      it("videoUsageByOrg lists an org with videos and two earlier reports once, with its videos", async () => {
        const last = report({ day: "2026-12-22", videos: 9 });
        await repo.insertUsageReport(last);
        await repo.insertUsageReport({ ...last, day: "2026-12-21" });
        await video({ host: last.host, status: "ready", size: 5, durationSeconds: 60 });

        expect(await repo.videoUsageByOrg(last.host, "2026-12-23")).toEqual([
          { orgId: org, videos: 1, storedSeconds: 60, storedBytes: 5 },
        ]);
      });

      it("videoUsageByOrg leaves out the orgs already reported for the day on the host", async () => {
        const host = prefixId("cloudflare");
        const gone = genId("organization");
        await pool.query(
          `insert into organizations (id, name, slug, created_by)
           select $1, 'Dutch in 90 Days', $1, created_by from organizations where id = $2`,
          [gone, org],
        );
        await video({ host, status: "ready", size: 5 });
        await video({ host, status: "ready", size: 5, orgId: otherOrg });
        await repo.insertUsageReport(report({ host, orgId: gone, day: "2026-12-22" }));
        await repo.insertUsageReport(report({ host, orgId: otherOrg, day: "2026-12-22" }));
        await repo.insertUsageReport(report({ orgId: otherOrg }));
        const listed = async () =>
          (await repo.videoUsageByOrg(host, "2026-12-23")).map(({ orgId }) => orgId).sort();

        expect(await listed()).toEqual([org, otherOrg, gone].sort());
        await repo.insertUsageReport(report({ host }));
        expect(await listed()).toEqual([otherOrg, gone].sort());
        await repo.insertUsageReport(report({ host, orgId: gone }));
        expect(await listed()).toEqual([otherOrg]);
      });

      it.each([
        { delivered: 600, onceMore: [["2026-12-24", 0, 0]] },
        { delivered: 0, onceMore: [] },
      ])(
        "a video removed before the run after a quiet day has its last morning of $delivered seconds reported",
        async ({ delivered, onceMore }) => {
          const deliveredOn: Record<string, number> = { "2026-12-23": delivered };
          const asked: string[] = [];
          const unused = () => {
            throw new Error("not used");
          };
          const host: VideoHost = {
            id: prefixId("cloudflare"),
            createUpload: unused,
            uploaded: unused,
            status: unused,
            playback: unused,
            remove: async () => {},
            usage: async ({ orgIds, from }) => {
              const day = from.toISOString().slice(0, 10);
              asked.push(day);
              return Object.fromEntries(
                orgIds.map((orgId) => [
                  orgId,
                  { ...undelivered, deliveredSeconds: deliveredOn[day] ?? 0 },
                ]),
              );
            },
          };
          const service = new AssetsServiceImpl({
            storage: {} as ObjectStorage,
            hosts: [host],
            activeHost: host.id,
            repo,
            uow: new DrizzleUnitOfWork(drizzle(pool), (tx) => ({
              assets: new DrizzleAssetsRepository(tx),
              outbox: new DrizzleOutboxAppender(tx),
            })),
            content: unused,
            usage: unused,
            uses: unused,
            scheduler: { at: async () => {} },
            memberImageMaxBytes: 1,
            memberFileMaxBytes: 1,
          });
          const run = (day: string) => service.reportVideoUsage(new Date(`${day}T14:00:00Z`));
          const { id } = await video({ host: host.id, status: "ready", size: 5 });

          await run("2026-12-22");
          await repo.delete(org, id);
          for (const day of ["2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26"]) {
            await run(day);
          }

          const expected = [
            ["2026-12-21", 1, 0],
            ["2026-12-22", 0, 0],
            ["2026-12-23", 0, delivered],
            ...onceMore,
          ];
          expect(
            (await saved(host.id)).map((row) => [
              row.day,
              row.videos,
              row.provider_delivered_seconds,
            ]),
          ).toEqual(expected);
          expect(asked).toEqual(expected.map(([day]) => day));
        },
      );

      it("videoUsageByOrg is one statement", async () => {
        const { repo: recorder, statements } = repoWith();
        expect(await recorder.videoUsageByOrg("cloudflare", "2026-12-23")).toEqual([]);
        expect(statements).toHaveLength(1);
      });

      it("insertUsageReport inserts once per org, host and day", async () => {
        const first = report();
        const row = {
          org_id: org,
          day: "2026-12-23",
          videos: 1,
          stored_seconds: 780.5,
          stored_bytes: "1503238553",
          provider_delivered_seconds: 600,
          provider_stored_seconds: 0,
          provider_stored_bytes: null,
        };

        expect(await repo.insertUsageReport(first)).toBe(true);
        expect(await repo.insertUsageReport({ ...first, videos: 9, storedBytes: 9 })).toBe(false);
        expect(await saved(first.host)).toEqual([row]);

        expect(await repo.insertUsageReport({ ...first, day: "2026-12-24" })).toBe(true);
        expect(await repo.insertUsageReport({ ...first, host: prefixId("mux") })).toBe(true);
        expect(await saved(first.host)).toEqual([row, { ...row, day: "2026-12-24" }]);
      });

      it("a report whose provider figures were not read is listed until they are filled in", async () => {
        const unread = report({
          provider: { deliveredSeconds: null, storedSeconds: null, storedBytes: null },
          providerRead: false,
        });
        await repo.insertUsageReport(unread);
        await repo.insertUsageReport(report({ host: unread.host, day: "2026-12-22" }));

        expect(await repo.unreadUsage(unread.host, "2026-12-23")).toEqual([unread]);
        expect(await repo.unreadUsage(unread.host, "2026-12-22")).toEqual([]);

        const filled = {
          ...unread,
          provider: { deliveredSeconds: 600, storedSeconds: 0, storedBytes: null },
          providerRead: true,
        };
        expect(await repo.markUsageRead(filled)).toBe(true);
        expect(await repo.markUsageRead(filled)).toBe(false);

        expect(await repo.unreadUsage(unread.host, "2026-12-23")).toEqual([]);
        expect((await saved(unread.host)).at(-1)).toMatchObject({
          day: "2026-12-23",
          videos: 1,
          provider_delivered_seconds: 600,
          provider_stored_seconds: 0,
        });
      });

      it("names the first day and the days reported on one host", async () => {
        const host = prefixId("bunny");
        expect(await repo.firstUsageDay(host)).toBeNull();

        await repo.insertUsageReport(report({ host, day: "2026-12-20" }));
        await repo.insertUsageReport(report({ host, day: "2026-12-22" }));

        expect(await repo.firstUsageDay(host)).toBe("2026-12-20");
        expect(await repo.reportedUsageDays(host, "2026-12-21")).toEqual(["2026-12-22"]);
        expect(await repo.reportedUsageDays(host, "2026-12-20")).toEqual([
          "2026-12-20",
          "2026-12-22",
        ]);
      });

      it("usage reports go when the organization is deleted", async () => {
        const leaving = genId("organization");
        await pool.query(
          `insert into organizations (id, name, slug, created_by)
           select $1, 'Greek in 90 Days', $1, created_by from organizations where id = $2`,
          [leaving, org],
        );
        const kept = report();
        await repo.insertUsageReport(kept);
        await repo.insertUsageReport({ ...kept, orgId: leaving });
        expect(await saved(kept.host)).toHaveLength(2);

        await pool.query("delete from organizations where id = $1", [leaving]);

        expect((await saved(kept.host)).map(({ org_id }) => org_id)).toEqual([org]);
      });
    });
  });
});
