import { afterAll, beforeAll, describe, it, expect } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { ConflictError } from "@headless-lms/core/shared/errors";
import { genId, prefixId } from "@headless-lms/core/shared/id";
import type { Asset } from "@headless-lms/core/types";
import { runMigrations } from "../migrate.js";
import { DrizzleAssetsRepository } from "./assets.js";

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
    expect(await repo.delete("org1", "ast_1")).toBe(false);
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
});
