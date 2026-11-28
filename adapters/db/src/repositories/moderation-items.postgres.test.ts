import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import type { ModerationItemsScope } from "@headless-lms/core/discussion";
import { runMigrations } from "../migrate.js";
import { DrizzleDiscussionRepository } from "./discussion.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("moderation items on Postgres", () => {
  let pool: pg.Pool;
  let repo: DrizzleDiscussionRepository;
  const org = genId("organization");
  const community = genId("community");
  const otherCommunity = genId("community");
  const spaces = { general: genId("space"), critique: genId("space") };
  const people = { emma: genId("orgUser"), oliver: genId("orgUser") };
  const ids = {
    pending: genId("post"),
    otherPending: genId("post"),
    flagged: genId("post"),
    resolved: genId("post"),
    comment: genId("comment"),
    message: genId("message"),
    otherMessage: genId("message"),
  };

  function scope(over: Partial<ModerationItemsScope> = {}): ModerationItemsScope {
    return {
      page: 1,
      pageSize: 20,
      communityId: community,
      spaceIds: Object.values(spaces),
      messages: true,
      direction: "asc",
      ...over,
    };
  }

  async function post(
    id: string,
    spaceId: string,
    status: "pending" | "published",
    title: string,
    createdAt: string,
  ): Promise<void> {
    await pool.query(
      `insert into posts (org_id, id, community_id, space_id, org_user_id, title, body, status, created_at)
       values ($1, $2, $3, $4, $5, $6, 'Body', $7, $8)`,
      [org, id, community, spaceId, people.emma, title, status, createdAt],
    );
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    repo = new DrizzleDiscussionRepository(drizzle(pool));
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    await pool.query(
      "insert into organizations (id, name, slug, owner_id) values ($1, 'Writers Room', $1, $2)",
      [org, owner],
    );
    for (const orgUserId of Object.values(people)) {
      const user = genId("user");
      await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@test`]);
      await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
        org,
        orgUserId,
        user,
      ]);
    }
    for (const id of [community, otherCommunity]) {
      await pool.query(
        "insert into content_items (org_id, id, type) values ($1, $2, 'community')",
        [org, id],
      );
      await pool.query(
        "insert into communities (org_id, id, title, slug) values ($1, $2, 'Writers', $2)",
        [org, id],
      );
    }
    for (const [seq, spaceId] of Object.values(spaces).entries()) {
      await pool.query(
        "insert into spaces (org_id, id, community_id, name, seq) values ($1, $2, $3, 'Space', $4)",
        [org, spaceId, community, seq],
      );
    }
    await post(ids.pending, spaces.general, "pending", "Sale on pens", "2026-05-01T09:00:00Z");
    await post(ids.otherPending, spaces.critique, "pending", "My poem", "2026-05-04T09:00:00Z");
    await post(ids.flagged, spaces.general, "published", "Hot take", "2026-04-01T09:00:00Z");
    await post(ids.resolved, spaces.general, "published", "Old news", "2026-04-01T09:00:00Z");
    const flag = async (postId: string, by: string, at: string, resolved = false) =>
      pool.query(
        `insert into post_flags (org_id, id, post_id, org_user_id, reason, created_at, resolved_at, resolution, resolved_by)
         values ($1, $2, $3, $4, 'rude', $5, $6, $7, $8)`,
        [
          org,
          genId("postFlag"),
          postId,
          by,
          at,
          resolved ? at : null,
          resolved ? "dismissed" : null,
          resolved ? by : null,
        ],
      );
    await flag(ids.flagged, people.oliver, "2026-05-03T09:00:00Z");
    await flag(ids.flagged, people.emma, "2026-05-02T09:00:00Z");
    await flag(ids.resolved, people.oliver, "2026-05-02T09:00:00Z", true);
    await pool.query(
      `insert into comments (org_id, id, post_id, community_id, org_user_id, body)
       values ($1, $2, $3, $4, $5, 'Buy cheap pens')`,
      [org, ids.comment, ids.flagged, community, people.emma],
    );
    await pool.query(
      `insert into comment_flags (org_id, id, comment_id, org_user_id, reason, created_at)
       values ($1, $2, $3, $4, 'spam', '2026-05-05T09:00:00Z')`,
      [org, genId("commentReport"), ids.comment, people.oliver],
    );
    for (const [communityId, messageId, at] of [
      [community, ids.message, "2026-05-06T09:00:00Z"],
      [otherCommunity, ids.otherMessage, "2026-05-06T09:00:00Z"],
    ] as const) {
      const chat = genId("chat");
      await pool.query(
        "insert into chats (org_id, id, community_id, kind) values ($1, $2, $3, 'group')",
        [org, chat, communityId],
      );
      await pool.query(
        "insert into messages (org_id, id, community_id, chat_id, org_user_id, body) values ($1, $2, $3, $4, $5, 'Cheap pens here')",
        [org, messageId, communityId, chat, people.emma],
      );
      await pool.query(
        `insert into message_flags (org_id, id, community_id, message_id, org_user_id, reason, created_at)
         values ($1, $2, $3, $4, $5, 'spam', $6)`,
        [org, genId("messageFlag"), communityId, messageId, people.oliver, at],
      );
    }
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("lists every kind in one page, oldest first, a flagged item dated by its oldest open flag", async () => {
    const page = await repo.listModerationItems(org, scope());
    expect(page.total).toBe(5);
    expect(page.rows.map((row) => [row.kind, row.id, row.spaceId])).toEqual([
      ["pending_post", ids.pending, spaces.general],
      ["flagged_post", ids.flagged, spaces.general],
      ["pending_post", ids.otherPending, spaces.critique],
      ["flagged_comment", ids.comment, spaces.general],
      ["flagged_message", ids.message, null],
    ]);
    expect(page.rows[1]?.createdAt.toISOString()).toBe("2026-05-02T09:00:00.000Z");
  });

  it("pages in the database, newest first on request", async () => {
    const page = await repo.listModerationItems(
      org,
      scope({ page: 2, pageSize: 2, direction: "desc" }),
    );
    expect(page.total).toBe(5);
    expect(page.rows.map((row) => row.id)).toEqual([ids.otherPending, ids.flagged]);
  });

  it("filters by space and kind, and leaves messages out when asked", async () => {
    const critique = await repo.listModerationItems(
      org,
      scope({ spaceIds: [spaces.critique], messages: false }),
    );
    expect(critique.rows.map((row) => row.id)).toEqual([ids.otherPending]);
    const comments = await repo.listModerationItems(org, scope({ kind: "flagged_comment" }));
    expect(comments.rows).toEqual([
      expect.objectContaining({ id: ids.comment, spaceId: spaces.general, postId: ids.flagged }),
    ]);
    expect(comments.total).toBe(1);
    const messages = await repo.listModerationItems(
      org,
      scope({ kind: "flagged_message", spaceIds: [] }),
    );
    expect(messages.rows.map((row) => row.id)).toEqual([ids.message]);
    const none = await repo.listModerationItems(
      org,
      scope({ kind: "flagged_message", messages: false }),
    );
    expect(none).toMatchObject({ rows: [], total: 0 });
  });

  it("searches the titles and bodies of what it lists", async () => {
    const found = await repo.listModerationItems(org, scope({ search: "pens" }));
    expect(found.rows.map((row) => row.id)).toEqual([ids.pending, ids.comment, ids.message]);
    expect(found.total).toBe(3);
  });

  it("serves the open flags of the posts and messages asked for, and counts the flagged messages", async () => {
    const postFlags = await repo.listOpenPostFlagsOn(org, [ids.flagged, ids.resolved]);
    expect(postFlags.map((flag) => flag.orgUserId)).toEqual([people.emma, people.oliver]);
    const messageFlags = await repo.listOpenMessageFlagsOn(org, [ids.message]);
    expect(messageFlags.map((flag) => flag.messageId)).toEqual([ids.message]);
    await expect(repo.flaggedMessageCount(org, community)).resolves.toBe(1);
    const [comment] = await repo.findComments(org, [ids.comment]);
    expect(comment).toMatchObject({ id: ids.comment, postId: ids.flagged, body: "Buy cheap pens" });
  });
});
