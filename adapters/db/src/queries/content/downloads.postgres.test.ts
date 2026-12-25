import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { createFileUrls } from "@headless-lms/core/assets";
import type { ReadScope } from "@headless-lms/core/content";
import { orgRoleSet } from "@headless-lms/core/organizations";
import { genId } from "@headless-lms/core/shared/id";
import { noopLogger } from "@headless-lms/core/shared/logger";
import { runMigrations } from "../../migrate.js";
import { DrizzleContentQueries } from "../content.js";
import { categoryLists, linksWithBrokenHosts } from "../testing.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("the files a download counts, on Postgres", () => {
  let pool: pg.Pool;
  let queries: DrizzleContentQueries;
  const org = genId("organization");
  const staff = genId("orgUser");
  const download = genId("download");
  const workbook = genId("asset");
  const video = genId("asset");
  const scope: ReadScope = { orgId: org, viewerId: staff, reads: { org: true, content: [] } };

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    queries = new DrizzleContentQueries(drizzle(pool), {
      roles: orgRoleSet(),
      fileUrls: createFileUrls((key) => `https://cdn.test/${key}`),
      links: linksWithBrokenHosts(noopLogger),
      categoryLists,
      logger: noopLogger,
    });
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    await pool.query(
      "insert into organizations (id, name, slug, created_by) values ($1, 'Spanish in 90 Days', $1, $2)",
      [org, owner],
    );
    await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
      org,
      staff,
      owner,
    ]);
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'download')", [
      org,
      download,
    ]);
    await pool.query(
      "insert into downloads (org_id, id, title, slug, status) values ($1, $2, 'Starter kit', $2, 'published')",
      [org, download],
    );
    await pool.query(
      `insert into assets (org_id, id, key, kind, filename, content_type, size, status, uploaded_by, host)
       values ($1, $2, $2, 'document', 'workbook.pdf', 'application/pdf', 2048, 'ready', $4, 'storage'),
              ($1, $3, $3, 'video', 'lesson-1.mp4', 'video/mp4', 5000, 'ready', $4, 'unwired')`,
      [org, workbook, video, staff],
    );
    await pool.query(
      `insert into download_assets (org_id, id, download_id, asset_id, seq)
       values ($1, $2, $3, $4, 0), ($1, $5, $3, $6, 1)`,
      [org, genId("downloadAsset"), download, workbook, genId("downloadAsset"), video],
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("counts a video whose link could not be signed, which the files leave out, in the detail and the list", async () => {
    const detail = await queries.getDownload(download, scope);
    const list = await queries.listDownloads({ page: 1, pageSize: 20 }, scope);

    expect(detail).toMatchObject({ fileCount: 2, totalSize: 7048 });
    expect(detail.files.map((file) => file.assetId)).toEqual([workbook]);
    expect(list.rows).toMatchObject([{ id: download, fileCount: 2, totalSize: 7048 }]);
  });
});
