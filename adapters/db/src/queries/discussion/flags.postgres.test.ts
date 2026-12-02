import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { flagsQueryAccess, type FlagsQueries } from "@headless-lms/core/discussion";
import { flagCountsSchema, flaggedItemSchema } from "@headless-lms/core/schemas";
import { ForbiddenError, NotFoundError } from "@headless-lms/core/shared/errors";
import { genId } from "@headless-lms/core/shared/id";
import { guardQueries, type GuardedQueries } from "@headless-lms/core/shared/queries";
import type { FlagsQuery } from "@headless-lms/core/types";
import { DrizzleFlagsQueries } from "./flags.js";
import { communityFixture, fileUrls, links, roles, type CommunityFixture } from "./testing.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("flags queries on Postgres", () => {
  let fixture: CommunityFixture;
  let queries: GuardedQueries<FlagsQueries>;
  const people = {
    sarah: genId("orgUser"),
    james: genId("orgUser"),
    emma: genId("orgUser"),
    oliver: genId("orgUser"),
    liam: genId("orgUser"),
  };
  const outsider = genId("orgUser");
  const communities = { cohort: genId("community"), alumni: genId("community") };
  const foreign = { community: genId("community"), space: genId("space"), post: genId("post") };
  const spaces = { general: genId("space"), clinic: genId("space"), alumni: genId("space") };
  const posts = { rude: genId("post"), calm: genId("post"), alumni: genId("post") };
  const comments = { spam: genId("comment"), gone: genId("comment") };
  const chat = genId("chat");
  const messages = { threat: genId("message"), deleted: genId("message") };
  const files = { photo: genId("asset"), unready: genId("asset") };

  const page = (query: Partial<FlagsQuery> = {}): FlagsQuery => ({
    page: 1,
    pageSize: 20,
    ...query,
  });

  async function list(orgUserId: string, query: Partial<FlagsQuery> = {}, communityId?: string) {
    const actor = await fixture.actorOf(orgUserId);
    return queries.listFlags(communityId ?? communities.cohort, page(query), actor);
  }

  async function flag(
    table: "post_flags" | "comment_flags" | "message_flags",
    itemId: string,
    orgUserId: string,
    reason: string,
    createdAt: string,
    resolved = false,
  ): Promise<void> {
    const { pool, org } = fixture;
    const column = {
      post_flags: "post_id",
      comment_flags: "comment_id",
      message_flags: "message_id",
    };
    const prefix = {
      post_flags: "postFlag",
      comment_flags: "commentReport",
      message_flags: "messageFlag",
    } as const;
    const community = table === "message_flags" ? ", community_id" : "";
    const communityValue = table === "message_flags" ? `, '${communities.cohort}'` : "";
    await pool.query(
      `insert into ${table} (org_id, id, ${column[table]}, org_user_id, reason, created_at, resolved_at, resolution, resolved_by${community})
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9${communityValue})`,
      [
        org,
        genId(prefix[table]),
        itemId,
        orgUserId,
        reason,
        createdAt,
        resolved ? new Date() : null,
        resolved ? "dismissed" : null,
        resolved ? people.james : null,
      ],
    );
  }

  beforeAll(async () => {
    fixture = await communityFixture(url!);
    queries = guardQueries<FlagsQueries>(
      new DrizzleFlagsQueries(fixture.db, { roles, fileUrls, links }),
      flagsQueryAccess,
    );
    const { org, elsewhere, pool } = fixture;

    await fixture.person(people.sarah, "sarah", ["Sarah", "Lee"]);
    await fixture.person(people.james, "james", ["James", "Park"]);
    await fixture.person(people.emma, "emma", ["Emma", null]);
    await fixture.person(people.oliver, "oliver", ["Oliver", "Reed"]);
    await fixture.person(people.liam, "liam", ["Liam", "Cole"]);
    await fixture.person(outsider, "piper", ["Piper", "Glass"], { orgId: elsewhere });

    await fixture.community(communities.cohort, "Cohort");
    await fixture.community(communities.alumni, "Alumni");
    await fixture.community(foreign.community, "Glass", { orgId: elsewhere });
    await fixture.space(spaces.general, communities.cohort, "General");
    await fixture.space(spaces.clinic, communities.cohort, "Clinic", "by_invite");
    await fixture.space(spaces.alumni, communities.alumni, "Lounge");
    await fixture.space(foreign.space, foreign.community, "Studio", "all_members", elsewhere);

    await fixture.role(people.sarah, "admin");
    await fixture.role(people.james, "moderator", communities.cohort);
    await fixture.role(people.liam, "moderator", communities.cohort);
    for (const member of [people.james, people.emma, people.oliver]) {
      await fixture.grant(member, communities.cohort);
    }

    await fixture.asset(files.photo, people.oliver, {
      kind: "image",
      filename: "photo.png",
      contentType: "image/png",
    });
    await fixture.asset(files.unready, people.oliver, {
      kind: "image",
      filename: "late.png",
      contentType: "image/png",
      status: "pending",
    });

    await fixture.post(posts.rude, communities.cohort, spaces.general, people.oliver, {
      title: "Rude",
      body: "You all stink",
      createdAt: "2026-11-01T09:00:00Z",
    });
    await fixture.post(posts.calm, communities.cohort, spaces.clinic, people.emma, {
      title: "Calm",
      status: "pending",
      createdAt: "2026-11-02T09:00:00Z",
    });
    await fixture.post(posts.alumni, communities.alumni, spaces.alumni, people.emma);
    await fixture.post(foreign.post, foreign.community, foreign.space, outsider, {}, elsewhere);
    await fixture.comment(comments.spam, posts.calm, communities.cohort, people.oliver, "Buy now");
    await fixture.comment(
      comments.gone,
      posts.rude,
      communities.cohort,
      people.emma,
      "Removed text",
      "removed",
    );

    await pool.query(
      "insert into chats (org_id, id, community_id, kind, status, created_by, locked_at, locked_by) values ($1, $2, $3, 'group', 'open', $4, $5, $6)",
      [org, chat, communities.cohort, people.oliver, "2026-11-09T09:00:00Z", people.james],
    );
    for (const [orgUserId, leftAt] of [
      [people.oliver, null],
      [people.emma, null],
      [people.james, "2026-11-05T09:00:00Z"],
    ] as const) {
      await pool.query(
        "insert into chat_users (org_id, community_id, chat_id, org_user_id, left_at) values ($1, $2, $3, $4, $5)",
        [org, communities.cohort, chat, orgUserId, leftAt],
      );
    }
    await pool.query(
      `insert into messages (org_id, id, community_id, chat_id, org_user_id, body, deleted_at, created_at) values
         ($1, $2, $3, $4, $5, 'Or else', null, '2026-11-03T09:00:00Z'),
         ($1, $6, $3, $4, $5, 'Taken back', '2026-11-04T10:00:00Z', '2026-11-04T09:00:00Z')`,
      [org, messages.threat, communities.cohort, chat, people.oliver, messages.deleted],
    );
    for (const [assetId, seq] of [
      [files.unready, 0],
      [files.photo, 1],
    ] as const) {
      await pool.query(
        "insert into message_attachments (org_id, community_id, message_id, asset_id, seq) values ($1, $2, $3, $4, $5)",
        [org, communities.cohort, messages.threat, assetId, seq],
      );
    }

    await flag("post_flags", posts.rude, people.emma, "rude", "2026-11-10T09:00:00Z");
    await flag("post_flags", posts.rude, people.james, "", "2026-11-14T09:00:00Z");
    await flag("post_flags", posts.calm, people.oliver, "dismissed", "2026-11-09T09:00:00Z", true);
    await flag("post_flags", posts.alumni, people.emma, "elsewhere", "2026-11-09T09:00:00Z");
    await flag("comment_flags", comments.spam, people.emma, "spam", "2026-11-11T09:00:00Z");
    await flag("comment_flags", comments.gone, people.oliver, "mean", "2026-11-13T09:00:00Z");
    await flag("message_flags", messages.threat, people.emma, "threat", "2026-11-12T09:00:00Z");
    await flag("message_flags", messages.deleted, people.emma, "gone", "2026-11-15T09:00:00Z");
    await pool.query(
      "insert into post_flags (org_id, id, post_id, org_user_id, reason) values ($1, $2, $3, $4, 'foreign')",
      [elsewhere, genId("postFlag"), foreign.post, outsider],
    );
  }, 120_000);

  afterAll(async () => {
    await fixture?.close();
  });

  it("lists every flagged item of the community once, in the order each was first flagged, with all its open flags", async () => {
    const found = await list(people.james);
    expect(found).toMatchObject({ total: 5, page: 1, pageSize: 20 });
    expect(
      found.rows.map((row) => [row.type, row.item.id, row.flags.map((one) => one.reason)]),
    ).toEqual([
      ["post", posts.rude, ["rude", ""]],
      ["comment", comments.spam, ["spam"]],
      ["message", messages.threat, ["threat"]],
      ["comment", comments.gone, ["mean"]],
      ["message", messages.deleted, ["gone"]],
    ]);
    expect(found.counts).toEqual({ post: 1, comment: 2, message: 2 });
    expect(found.rows[0]?.flaggedAt).toEqual(new Date("2026-11-10T09:00:00Z"));
  });

  it("returns rows and counts that parse against the schema", async () => {
    const found = await list(people.sarah);
    expect(found.rows).toHaveLength(5);
    for (const row of found.rows) {
      expect(flaggedItemSchema.parse(row)).toEqual(row);
    }
    expect(flagCountsSchema.parse(found.counts)).toEqual(found.counts);
  });

  it("joins a flagged post with its author, its space, its mentions and who flagged it", async () => {
    const { pool, org } = fixture;
    await pool.query(
      "insert into mentions (org_id, item_type, item_id, org_user_id, created_at) values ($1, 'post', $2, $3, '2026-11-01T09:00:00Z')",
      [org, posts.rude, people.emma],
    );
    const [row] = (await list(people.james, { type: "post" })).rows;
    await pool.query("delete from mentions where org_id = $1 and item_id = $2", [org, posts.rude]);
    expect(row).toMatchObject({
      type: "post",
      flags: [
        { reason: "rude", reporter: { id: people.emma, firstName: "Emma", team: false } },
        { reason: "", reporter: { id: people.james, team: true, roleName: "Moderator" } },
      ],
      item: {
        id: posts.rude,
        title: "Rude",
        body: "You all stink",
        status: "published",
        author: { id: people.oliver, displayName: "Oliver Reed" },
        mentions: [{ orgUserId: people.emma, name: expect.any(String) }],
      },
      space: { id: spaces.general, name: "General" },
    });
    expect(row?.flags[0]?.createdAt).toEqual(new Date("2026-11-10T09:00:00Z"));
    expect(row?.item.createdAt).toEqual(new Date("2026-11-01T09:00:00Z"));
  });

  it("joins a flagged comment with its post and space, body included when removed", async () => {
    const rows = (await list(people.james, { type: "comment" })).rows;
    expect(rows).toMatchObject([
      {
        type: "comment",
        item: {
          id: comments.spam,
          postId: posts.calm,
          postTitle: "Calm",
          body: "Buy now",
          status: "published",
          author: { id: people.oliver },
          mentions: [],
        },
        space: { id: spaces.clinic, name: "Clinic" },
      },
      {
        type: "comment",
        item: { id: comments.gone, postId: posts.rude, body: "Removed text", status: "removed" },
        space: { id: spaces.general, name: "General" },
      },
    ]);
  });

  it("joins a flagged message with its chat, its ready attachments and its body when deleted", async () => {
    const rows = (await list(people.james, { type: "message" })).rows;
    expect(rows).toMatchObject([
      {
        type: "message",
        item: {
          id: messages.threat,
          body: "Or else",
          deletedAt: null,
          attachments: [{ assetId: files.photo, url: `https://files.test/uploads/${files.photo}` }],
          author: { id: people.oliver },
        },
        chat: { id: chat, kind: "group", participantCount: 2 },
      },
      {
        type: "message",
        item: { id: messages.deleted, body: "Taken back", attachments: [] },
      },
    ]);
    const [threat, deleted] = rows;
    if (threat?.type !== "message" || deleted?.type !== "message") {
      throw new Error("expected message flags");
    }
    expect(threat.chat.lockedAt).toEqual(new Date("2026-11-09T09:00:00Z"));
    expect(deleted.item.deletedAt).toEqual(new Date("2026-11-04T10:00:00Z"));
  });

  it("filters by type, by space and by item, and counts flagged items past the type and item filters", async () => {
    const byType = await list(people.james, { type: "comment" });
    expect(byType.total).toBe(2);
    expect(byType.counts).toEqual({ post: 1, comment: 2, message: 2 });
    const bySpace = await list(people.james, { spaceId: spaces.general });
    expect(bySpace.rows.map((row) => [row.type, row.item.id])).toEqual([
      ["post", posts.rude],
      ["comment", comments.gone],
    ]);
    expect(bySpace.total).toBe(2);
    expect(bySpace.counts).toEqual({ post: 1, comment: 1, message: 0 });
    const both = await list(people.james, { spaceId: spaces.clinic, type: "post" });
    expect(both).toMatchObject({ rows: [], total: 0 });
    expect(both.counts).toEqual({ post: 0, comment: 1, message: 0 });
    const byItem = await list(people.james, { itemId: posts.rude });
    expect(byItem.rows.map((row) => [row.item.id, row.flags.length])).toEqual([[posts.rude, 2]]);
    expect(byItem.total).toBe(1);
    expect(byItem.counts).toEqual({ post: 1, comment: 2, message: 2 });
    expect(await list(people.james, { itemId: posts.calm })).toMatchObject({ rows: [], total: 0 });
  });

  it("pages by item, so an item's flags are never split across pages", async () => {
    const first = await list(people.james, { page: 1, pageSize: 1 });
    expect(first.rows.map((row) => [row.item.id, row.flags.length])).toEqual([[posts.rude, 2]]);
    const second = await list(people.james, { page: 2, pageSize: 3 });
    expect(second.rows.map((row) => row.item.id)).toEqual([comments.gone, messages.deleted]);
    expect(second).toMatchObject({ total: 5, page: 2, pageSize: 3 });
    const beyond = await list(people.james, { page: 9, pageSize: 4 });
    expect(beyond).toMatchObject({ rows: [], total: 5 });
    expect(beyond.counts).toEqual({ post: 1, comment: 2, message: 2 });
  });

  it("refuses a caller who does not moderate the community", async () => {
    await expect(list(people.emma)).rejects.toThrow(ForbiddenError);
    await expect(list(people.james, {}, communities.alumni)).rejects.toThrow(ForbiddenError);
  });

  it("answers not found to a moderator who is not a member, and for a community of another organization", async () => {
    await expect(list(people.liam)).rejects.toThrow(NotFoundError);
    await expect(list(people.sarah, {}, foreign.community)).rejects.toThrow(NotFoundError);
    await expect(list(people.sarah, {}, genId("community"))).rejects.toThrow(NotFoundError);
  });

  it("keeps to the community asked for", async () => {
    const alumni = await list(people.sarah, {}, communities.alumni);
    expect(alumni.rows.map((row) => row.flags.map((one) => one.reason))).toEqual([["elsewhere"]]);
    expect(alumni.counts).toEqual({ post: 1, comment: 0, message: 0 });
  });
});
