import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import { runMigrations } from "../migrate.js";
import { DrizzleDiscussionRepository } from "./discussion.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("post lists on Postgres", () => {
  let pool: pg.Pool;
  let repo: DrizzleDiscussionRepository;
  const org = genId("organization");
  const community = genId("community");
  const space = genId("space");
  const emma = genId("orgUser");
  const posts = { old: genId("post"), pinned: genId("post"), recent: genId("post") };
  const PAGE = { page: 1, pageSize: 20 };

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    repo = new DrizzleDiscussionRepository(drizzle(pool));
    const owner = genId("user");
    const user = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2), ($3, $4)", [
      owner,
      `${owner}@test`,
      user,
      `${user}@test`,
    ]);
    await pool.query(
      "insert into organizations (id, name, slug, owner_id) values ($1, 'Garden Club', $1, $2)",
      [org, owner],
    );
    await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
      org,
      emma,
      user,
    ]);
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'community')", [
      org,
      community,
    ]);
    await pool.query(
      "insert into communities (org_id, id, title, slug) values ($1, $2, 'Garden', $2)",
      [org, community],
    );
    await pool.query(
      "insert into spaces (org_id, id, community_id, name, seq) values ($1, $2, $3, 'Beds', 0)",
      [org, space, community],
    );
    for (const [id, title, body, at, pinned] of [
      [posts.old, "Tomato blight", "Leaves turning brown", "2026-05-01T09:00:00Z", false],
      [posts.pinned, "Welcome", "Read this first", "2026-05-02T09:00:00Z", true],
      [posts.recent, "Seed swap", "Bring tomato seeds", "2026-05-03T09:00:00Z", false],
    ] as const) {
      await pool.query(
        `insert into posts (org_id, id, community_id, space_id, org_user_id, title, body, status, published_at, pinned, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, 'published', $8, $9, $8)`,
        [org, id, community, space, emma, title, body, at, pinned],
      );
      await pool.query(
        "insert into post_bookmarks (org_id, post_id, org_user_id, created_at) values ($1, $2, $3, $4)",
        [org, id, emma, at],
      );
    }
  });

  afterAll(async () => {
    await pool?.end();
  });

  const ids = (page: { rows: { id: string }[] }) => page.rows.map((row) => row.id);

  it("serves the feed pinned first, newest first by default, oldest first on request", async () => {
    expect(ids(await repo.listPublishedPosts(org, [space], PAGE))).toEqual([
      posts.pinned,
      posts.recent,
      posts.old,
    ]);
    expect(
      ids(await repo.listPublishedPosts(org, [space], { ...PAGE, sort: "publishedAt" })),
    ).toEqual([posts.pinned, posts.old, posts.recent]);
  });

  it("searches the titles and text of the feed, own posts and bookmarks", async () => {
    const feed = await repo.listPublishedPosts(org, [space], { ...PAGE, search: "tomato" });
    expect(ids(feed)).toEqual([posts.recent, posts.old]);
    expect(feed.total).toBe(2);
    const own = await repo.listPostsByAuthor(org, emma, [space], { ...PAGE, search: "welcome" });
    expect(ids(own)).toEqual([posts.pinned]);
    const saved = await repo.listBookmarkedPosts(org, emma, [space], {
      ...PAGE,
      search: "seed",
      visibleStatuses: ["published"],
    });
    expect(ids(saved)).toEqual([posts.recent]);
  });

  it("sorts own posts and bookmarks both ways", async () => {
    expect(
      ids(await repo.listPostsByAuthor(org, emma, [space], { ...PAGE, sort: "createdAt" })),
    ).toEqual([posts.old, posts.pinned, posts.recent]);
    expect(
      ids(
        await repo.listBookmarkedPosts(org, emma, [space], {
          ...PAGE,
          visibleStatuses: ["published"],
        }),
      ),
    ).toEqual([posts.recent, posts.pinned, posts.old]);
    expect(
      ids(
        await repo.listBookmarkedPosts(org, emma, [space], {
          ...PAGE,
          sort: "bookmarkedAt",
          visibleStatuses: ["published"],
        }),
      ),
    ).toEqual([posts.old, posts.pinned, posts.recent]);
  });
});
