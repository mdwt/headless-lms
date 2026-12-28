import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import { runMigrations } from "../migrate.js";
import { DrizzleDiscussionRepository } from "./discussion.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("published posts between on Postgres", () => {
  let pool: pg.Pool;
  let repo: DrizzleDiscussionRepository;
  const org = genId("organization");
  const otherOrg = genId("organization");
  const community = genId("community");
  const space = genId("space");

  async function post(orgId: string, communityId: string, spaceId: string): Promise<string> {
    const id = genId("post");
    await pool.query(
      `insert into posts (org_id, id, community_id, space_id, title, body, status, published_at)
       values ($1, $2, $3, $4, 'Kiln day', 'Saturday', 'published', now() - interval '1 day')`,
      [orgId, id, communityId, spaceId],
    );
    return id;
  }

  async function comment(
    orgId: string,
    communityId: string,
    postId: string,
    status = "published",
  ): Promise<void> {
    await pool.query(
      "insert into comments (org_id, id, post_id, community_id, body, status) values ($1, $2, $3, $4, 'Nice glaze', $5)",
      [orgId, genId("comment"), postId, communityId, status],
    );
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url, max: 4 });
    repo = new DrizzleDiscussionRepository(drizzle(pool));
    const user = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@test`]);
    for (const id of [org, otherOrg]) {
      await pool.query(
        "insert into organizations (id, name, slug, created_by) values ($1, 'Clay Works', $1, $2)",
        [id, user],
      );
    }
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'community')", [
      org,
      community,
    ]);
    await pool.query(
      "insert into communities (org_id, id, title, slug, status) values ($1, $2, 'Studio', $2, 'published')",
      [org, community],
    );
    await pool.query(
      "insert into spaces (org_id, id, community_id, name, seq) values ($1, $2, $3, 'General', 1)",
      [org, space, community],
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("counts each post's own published comments", async () => {
    const none = await post(org, community, space);
    const one = await post(org, community, space);
    const three = await post(org, community, space);
    await comment(org, community, one);
    for (let i = 0; i < 3; i++) {
      await comment(org, community, three);
    }
    await comment(org, community, three, "removed");
    await comment(org, community, three, "pending");

    const rows = await repo.publishedPostsBetween(
      org,
      community,
      new Date(Date.now() - 7 * 86_400_000),
      new Date(),
    );
    const counts = Object.fromEntries(rows.map((row) => [row.postId, row.commentCount]));
    expect(counts).toEqual({ [none]: 0, [one]: 1, [three]: 3 });
  });
});
