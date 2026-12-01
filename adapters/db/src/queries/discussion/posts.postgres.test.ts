import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createPostFileUrls,
  postsQueryAccess,
  type PostsQueries,
} from "@headless-lms/core/discussion";
import { postDetailSchema, postListItemSchema } from "@headless-lms/core/schemas";
import { ForbiddenError, NotFoundError } from "@headless-lms/core/shared/errors";
import { genId } from "@headless-lms/core/shared/id";
import { guardQueries, type GuardedQueries } from "@headless-lms/core/shared/queries";
import type { PostsQuery } from "@headless-lms/core/types";
import { DrizzlePostsQueries } from "./posts.js";
import { communityFixture, fileUrls, roles, signed, type CommunityFixture } from "./testing.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("posts queries on Postgres", () => {
  let fixture: CommunityFixture;
  let queries: GuardedQueries<PostsQueries>;
  const people = {
    sarah: genId("orgUser"),
    james: genId("orgUser"),
    emma: genId("orgUser"),
    oliver: genId("orgUser"),
    liam: genId("orgUser"),
    ruby: genId("orgUser"),
    noah: genId("orgUser"),
  };
  const outsider = genId("orgUser");
  const communities = { cohort: genId("community"), alumni: genId("community") };
  const foreign = { community: genId("community"), space: genId("space"), post: genId("post") };
  const spaces = { general: genId("space"), clinic: genId("space"), alumni: genId("space") };
  const topics = { grammar: genId("topic") };
  const files = {
    cover: genId("asset"),
    photo: genId("asset"),
    sheet: genId("asset"),
    unready: genId("asset"),
  };
  const posts = {
    welcome: genId("post"),
    pinned: genId("post"),
    clinic: genId("post"),
    draft: genId("post"),
    pending: genId("post"),
    removed: genId("post"),
    scheduled: genId("post"),
    alumni: genId("post"),
  };

  const page = (query: Partial<PostsQuery> = {}): PostsQuery => ({
    page: 1,
    pageSize: 20,
    ...query,
  });
  const named = (ids: string[]) =>
    ids.map((id) => Object.entries(posts).find(([, value]) => value === id)?.[0] ?? id);

  async function list(orgUserId: string, query: Partial<PostsQuery> = {}, orgId?: string) {
    const actor = await fixture.actorOf(orgUserId, orgId);
    return queries.listPosts(communities.cohort, page(query), actor);
  }

  async function names(orgUserId: string, query: Partial<PostsQuery> = {}) {
    return named((await list(orgUserId, query)).rows.map((row) => row.id));
  }

  async function get(orgUserId: string, postId: string, orgId?: string) {
    return queries.getPost(postId, await fixture.actorOf(orgUserId, orgId));
  }

  beforeAll(async () => {
    fixture = await communityFixture(url!);
    queries = guardQueries<PostsQueries>(
      new DrizzlePostsQueries(fixture.db, {
        roles,
        fileUrls,
        files: createPostFileUrls({ fileUrls, signed }),
        bodies: {
          parse: (body) => ({
            text: body,
            mentions: [],
            assetIds: [...body.matchAll(/asset:(\w+)/g)].map((match) => match[1]!),
          }),
        },
      }),
      postsQueryAccess,
    );
    const { org, elsewhere, pool } = fixture;

    await fixture.person(people.sarah, "sarah", ["Sarah", "Lee"], { displayName: "Profe Sarah" });
    await fixture.person(people.james, "james", ["James", "Park"]);
    await fixture.person(people.emma, "emma", ["Emma", null]);
    await fixture.person(people.oliver, "oliver", ["Oliver", "Reed"]);
    await fixture.person(people.liam, "liam", ["Liam", "Cole"]);
    await fixture.person(people.ruby, "ruby", ["Ruby", "Fox"], { status: "invited" });
    await fixture.person(people.noah, "noah", [null, null]);
    await fixture.person(outsider, "piper", ["Piper", "Glass"], { orgId: elsewhere });

    await fixture.community(communities.cohort, "Cohort");
    await fixture.community(communities.alumni, "Alumni");
    await fixture.community(foreign.community, "Glass", { orgId: elsewhere });
    await fixture.space(spaces.general, communities.cohort, "General");
    await fixture.space(spaces.clinic, communities.cohort, "Clinic", "by_invite");
    await fixture.space(spaces.alumni, communities.alumni, "Lounge");
    await fixture.space(foreign.space, foreign.community, "Studio", "all_members", elsewhere);
    await fixture.topic(topics.grammar, spaces.general, "Grammar");

    await fixture.role(people.sarah, "admin");
    await fixture.role(people.james, "moderator", communities.cohort);
    for (const member of [people.james, people.emma, people.oliver, people.noah]) {
      await fixture.grant(member, communities.cohort);
    }
    await fixture.grant(people.emma, communities.alumni);
    await fixture.grant(outsider, foreign.community, elsewhere);
    await fixture.place(spaces.clinic, communities.cohort, people.oliver);

    await fixture.asset(files.cover, people.emma, {
      kind: "image",
      filename: "cover.png",
      contentType: "image/png",
    });
    await fixture.asset(files.photo, people.emma, {
      kind: "image",
      filename: "photo.png",
      contentType: "image/png",
    });
    await fixture.asset(files.sheet, people.emma, {
      kind: "document",
      filename: "verbs.xlsx",
      contentType: "application/vnd.ms-excel",
    });
    await fixture.asset(files.unready, people.emma, {
      kind: "image",
      filename: "late.png",
      contentType: "image/png",
      status: "pending",
    });

    await fixture.post(posts.welcome, communities.cohort, spaces.general, people.emma, {
      title: "Welcome",
      body: `Hola <@${people.oliver}> ![a](asset:${files.photo}) [b](asset:${files.sheet}) ![c](asset:${files.unready}) ${files.cover}`,
      topicId: topics.grammar,
      coverAssetId: files.cover,
      publishedAt: "2026-11-02T09:00:00Z",
      createdAt: "2026-11-02T08:00:00Z",
    });
    await fixture.post(posts.pinned, communities.cohort, spaces.general, people.oliver, {
      title: "Rules",
      pinned: true,
      publishedAt: "2026-11-01T09:00:00Z",
      createdAt: "2026-11-01T09:00:00Z",
    });
    await fixture.post(posts.clinic, communities.cohort, spaces.clinic, people.james, {
      title: "Clinic notes",
      publishedAt: "2026-11-03T09:00:00Z",
      createdAt: "2026-11-03T09:00:00Z",
    });
    await fixture.post(posts.draft, communities.cohort, spaces.general, people.emma, {
      status: "draft",
      coverAssetId: files.cover,
      createdAt: "2026-11-04T09:00:00Z",
    });
    await fixture.post(posts.pending, communities.cohort, spaces.general, people.emma, {
      status: "pending",
      createdAt: "2026-11-05T09:00:00Z",
    });
    await fixture.post(posts.removed, communities.cohort, spaces.general, people.oliver, {
      status: "removed",
      removedBy: people.james,
      createdAt: "2026-11-06T09:00:00Z",
    });
    await fixture.post(posts.scheduled, communities.cohort, spaces.general, people.emma, {
      status: "scheduled",
      createdAt: "2026-11-07T09:00:00Z",
    });
    await fixture.post(posts.alumni, communities.alumni, spaces.alumni, people.emma);
    await fixture.post(foreign.post, foreign.community, foreign.space, outsider, {}, elsewhere);

    for (const [orgUserId, emoji] of [
      [people.james, "👍"],
      [people.oliver, "👍"],
      [people.emma, "🎉"],
    ] as const) {
      await pool.query(
        "insert into post_reactions (org_id, post_id, org_user_id, emoji) values ($1, $2, $3, $4)",
        [org, posts.welcome, orgUserId, emoji],
      );
    }
    await fixture.comment(genId("comment"), posts.welcome, communities.cohort, people.oliver, "Hi");
    await fixture.comment(genId("comment"), posts.welcome, communities.cohort, people.james, "Yo");
    await fixture.comment(
      genId("comment"),
      posts.welcome,
      communities.cohort,
      people.noah,
      "Held",
      "pending",
    );
    for (const [postId, at] of [
      [posts.welcome, "2026-11-10T09:00:00Z"],
      [posts.pinned, "2026-11-11T09:00:00Z"],
    ] as const) {
      await pool.query(
        "insert into post_bookmarks (org_id, post_id, org_user_id, created_at) values ($1, $2, $3, $4)",
        [org, postId, people.oliver, at],
      );
    }
    await pool.query(
      `insert into subscriptions (org_id, org_user_id, item_type, item_id, state, muted_until)
       values ($1, $2, 'post', $3, 'following', null),
              ($1, $4, 'post', $3, 'muted', now() - interval '1 hour'),
              ($1, $5, 'post', $3, 'muted', now() + interval '1 hour')`,
      [org, people.oliver, posts.welcome, people.emma, people.james],
    );
    for (const [index, mentioned] of [
      people.oliver,
      people.noah,
      people.ruby,
      people.sarah,
    ].entries()) {
      await pool.query(
        "insert into mentions (org_id, item_type, item_id, org_user_id, created_at) values ($1, 'post', $2, $3, $4)",
        [org, posts.welcome, mentioned, `2026-11-02T08:00:0${index}Z`],
      );
    }
    await pool.query(
      `insert into post_flags (org_id, id, post_id, org_user_id, reason, created_at) values
         ($1, $2, $3, $4, 'rude', '2026-11-08T09:00:00Z'),
         ($1, $5, $3, $6, '', '2026-11-08T10:00:00Z'),
         ($1, $7, $8, $6, 'spam', '2026-11-07T09:00:00Z')`,
      [
        org,
        genId("postFlag"),
        posts.welcome,
        people.oliver,
        genId("postFlag"),
        people.noah,
        genId("postFlag"),
        posts.pending,
      ],
    );
    await pool.query(
      `insert into post_flags (org_id, id, post_id, org_user_id, reason, resolved_at, resolution, resolved_by)
       values ($1, $2, $3, $4, 'old', now(), 'dismissed', $5)`,
      [org, genId("postFlag"), posts.pinned, people.emma, people.james],
    );
  }, 120_000);

  afterAll(async () => {
    await fixture?.close();
  });

  describe("listPosts", () => {
    it("returns the published posts of the spaces the caller can open, pinned first then newest published", async () => {
      expect(await names(people.oliver, { status: ["published"] })).toEqual([
        "pinned",
        "clinic",
        "welcome",
      ]);
      expect(await names(people.noah, { status: ["published"] })).toEqual(["pinned", "welcome"]);
      expect(await names(people.sarah, { status: ["published"] })).toEqual([
        "pinned",
        "clinic",
        "welcome",
      ]);
    });

    it("adds the caller's own posts in every status when no status is asked for", async () => {
      const own = await names(people.emma);
      expect(own.slice(0, 2)).toEqual(["pinned", "welcome"]);
      expect(own.slice(2).sort()).toEqual(["draft", "pending", "scheduled"]);
      expect(await names(people.noah)).toEqual(["pinned", "welcome"]);
    });

    it("shows pending and removed posts to a moderator and to their author only", async () => {
      expect(await names(people.james, { status: ["pending"] })).toEqual(["pending"]);
      expect(await names(people.james, { status: ["removed"] })).toEqual(["removed"]);
      expect(await names(people.oliver, { status: ["removed"] })).toEqual(["removed"]);
      expect(await names(people.noah, { status: ["pending", "removed"] })).toEqual([]);
      expect(await names(people.emma, { status: ["pending"] })).toEqual(["pending"]);
    });

    it("shows drafts and scheduled posts to their author only", async () => {
      expect(
        await names(people.emma, { status: ["draft", "scheduled"], sort: "-createdAt" }),
      ).toEqual(["scheduled", "draft"]);
      expect(await names(people.james, { status: ["draft", "scheduled"] })).toEqual([]);
      expect(await names(people.sarah, { status: ["draft", "scheduled"] })).toEqual([]);
    });

    it("filters by author, space, topic and bookmark", async () => {
      expect(await names(people.emma, { author: "me", sort: "-createdAt" })).toEqual([
        "scheduled",
        "pending",
        "draft",
        "welcome",
      ]);
      expect(await names(people.noah, { author: people.emma })).toEqual(["welcome"]);
      expect(await names(people.oliver, { spaceId: spaces.clinic })).toEqual(["clinic"]);
      expect(await names(people.noah, { spaceId: spaces.clinic })).toEqual([]);
      expect(await names(people.oliver, { topicId: topics.grammar })).toEqual(["welcome"]);
      expect(await names(people.oliver, { bookmarked: true, sort: "-bookmarkedAt" })).toEqual([
        "pinned",
        "welcome",
      ]);
      expect(await names(people.oliver, { bookmarked: true, sort: "bookmarkedAt" })).toEqual([
        "welcome",
        "pinned",
      ]);
      expect(
        await names(people.oliver, { bookmarked: false, status: ["published"] }),
      ).toEqual(["clinic"]);
    });

    it("sorts by publication and creation time", async () => {
      expect(await names(people.oliver, { status: ["published"], sort: "publishedAt" })).toEqual([
        "pinned",
        "welcome",
        "clinic",
      ]);
      expect(await names(people.oliver, { status: ["published"], sort: "-publishedAt" })).toEqual([
        "clinic",
        "welcome",
        "pinned",
      ]);
      expect(await names(people.james, { status: ["pending", "removed"], sort: "createdAt" })).toEqual(
        ["pending", "removed"],
      );
    });

    it("filters and sorts by open flags for a moderator and refuses the filter to anyone else", async () => {
      expect(await names(people.james, { flagged: true, sort: "flaggedAt" })).toEqual([
        "pending",
        "welcome",
      ]);
      expect(await names(people.james, { flagged: true, sort: "-flaggedAt" })).toEqual([
        "welcome",
        "pending",
      ]);
      expect(await names(people.james, { flagged: false, status: ["published"] })).toEqual([
        "pinned",
        "clinic",
      ]);
      await expect(list(people.emma, { flagged: true })).rejects.toThrow(ForbiddenError);
      await expect(list(people.emma, { flagged: false })).rejects.toThrow(ForbiddenError);
      expect((await names(people.noah, { sort: "flaggedAt" })).sort()).toEqual([
        "pinned",
        "welcome",
      ]);
    });

    it("pages in the statement and counts every match", async () => {
      const first = await list(people.oliver, { status: ["published"], pageSize: 2 });
      expect(named(first.rows.map((row) => row.id))).toEqual(["pinned", "clinic"]);
      expect(first).toMatchObject({ total: 3, page: 1, pageSize: 2 });
      const second = await list(people.oliver, { status: ["published"], pageSize: 2, page: 2 });
      expect(named(second.rows.map((row) => row.id))).toEqual(["welcome"]);
      const beyond = await list(people.oliver, { status: ["published"], pageSize: 2, page: 5 });
      expect(beyond).toMatchObject({ rows: [], total: 3, page: 5 });
    });

    it("answers not found to a person who is not a member, in another organization, or for an unknown community", async () => {
      await expect(list(people.liam)).rejects.toThrow(NotFoundError);
      await expect(list(outsider, {}, fixture.elsewhere)).rejects.toThrow(NotFoundError);
      const sarah = await fixture.actorOf(people.sarah);
      await expect(queries.listPosts(genId("community"), page(), sarah)).rejects.toThrow(
        NotFoundError,
      );
      await expect(queries.listPosts(foreign.community, page(), sarah)).rejects.toThrow(
        NotFoundError,
      );
    });

    it("keeps to the community asked for", async () => {
      const emma = await fixture.actorOf(people.emma);
      const alumni = await queries.listPosts(communities.alumni, page(), emma);
      expect(named(alumni.rows.map((row) => row.id))).toEqual(["alumni"]);
    });

    it("returns rows that parse against the schema", async () => {
      for (const orgUserId of [people.james, people.emma, people.oliver]) {
        const found = await list(orgUserId);
        expect(found.rows.length).toBeGreaterThan(0);
        for (const row of found.rows) {
          expect(postListItemSchema.parse(row)).toEqual(row);
        }
      }
    });
  });

  describe("getPost", () => {
    it("joins the space, the author, the counts and the caller's own marks", async () => {
      const post = await get(people.oliver, posts.welcome);
      expect(postDetailSchema.parse(post)).toEqual(post);
      expect(post).toMatchObject({
        id: posts.welcome,
        communityId: communities.cohort,
        space: { id: spaces.general, name: "General" },
        orgUserId: people.emma,
        author: { id: people.emma, firstName: "Emma", displayName: "Emma", team: false },
        topicId: topics.grammar,
        title: "Welcome",
        status: "published",
        reactions: { "👍": 2, "🎉": 1 },
        viewerReaction: "👍",
        commentCount: 2,
        subscription: { state: "following", mutedUntil: null },
        bookmarked: true,
        flags: null,
      });
      expect(post.publishedAt).toEqual(new Date("2026-11-02T09:00:00Z"));
      expect(post.mentions).toEqual([
        { orgUserId: people.oliver, name: "Oliver Reed" },
        { orgUserId: people.noah, name: "A member" },
        { orgUserId: people.ruby, name: "A member" },
        { orgUserId: people.sarah, name: "Profe Sarah" },
      ]);
    });

    it("drops a mute that has run out and keeps one that still applies", async () => {
      expect((await get(people.emma, posts.welcome)).subscription).toBeNull();
      expect((await get(people.james, posts.welcome)).subscription).toMatchObject({
        state: "muted",
      });
      expect((await get(people.noah, posts.welcome)).subscription).toBeNull();
    });

    it("links the ready files the body shows, in the order the body names them", async () => {
      const post = await get(people.noah, posts.welcome);
      expect(Object.keys(post.assets)).toEqual([files.photo, files.sheet]);
      expect(post.assets[files.photo]).toEqual({
        url: `https://files.test/uploads/${files.photo}`,
        kind: "image",
        filename: "photo.png",
        size: 1200,
      });
      expect(post.assets[files.sheet]?.url).toBe(
        `https://files.test/uploads/${files.sheet}?download=verbs.xlsx`,
      );
    });

    it("gives a published cover its public URL and any other cover a signed link", async () => {
      expect((await get(people.noah, posts.welcome)).coverUrl).toBe(
        fileUrls.publicImage(fixture.org, posts.welcome, files.cover),
      );
      expect((await get(people.emma, posts.draft)).coverUrl).toBe(
        `https://files.test/uploads/${files.cover}`,
      );
      expect((await get(people.noah, posts.pinned)).coverUrl).toBeNull();
    });

    it("shows a moderator the open flags, oldest first, with who raised them", async () => {
      const post = await get(people.james, posts.welcome);
      expect(post.flags).toMatchObject([
        { reason: "rude", reporter: { id: people.oliver, firstName: "Oliver" } },
        { reason: "", reporter: { id: people.noah, displayName: null } },
      ]);
      expect(post.flags?.[0]?.createdAt).toEqual(new Date("2026-11-08T09:00:00Z"));
      expect((await get(people.james, posts.pinned)).flags).toEqual([]);
      expect((await get(people.sarah, posts.pinned)).flags).toEqual([]);
      expect((await get(people.oliver, posts.pinned)).flags).toBeNull();
    });

    it("badges an author with their role on the community", async () => {
      expect((await get(people.oliver, posts.clinic)).author).toMatchObject({
        id: people.james,
        team: true,
        roleName: "Moderator",
      });
    });

    it("answers not found for a post the caller may not see", async () => {
      await expect(get(people.noah, posts.clinic)).rejects.toThrow(NotFoundError);
      await expect(get(people.noah, posts.removed)).rejects.toThrow(NotFoundError);
      await expect(get(people.james, posts.draft)).rejects.toThrow(NotFoundError);
      await expect(get(people.liam, posts.welcome)).rejects.toThrow(NotFoundError);
      await expect(get(people.sarah, foreign.post)).rejects.toThrow(NotFoundError);
      await expect(get(outsider, posts.welcome, fixture.elsewhere)).rejects.toThrow(NotFoundError);
      await expect(get(people.sarah, genId("post"))).rejects.toThrow(NotFoundError);
    });

    it("shows a post to its author in any status and a held post to a moderator", async () => {
      expect((await get(people.emma, posts.scheduled)).status).toBe("scheduled");
      expect((await get(people.oliver, posts.removed)).removedBy).toBe(people.james);
      expect((await get(people.james, posts.pending)).status).toBe("pending");
      expect((await get(people.sarah, posts.removed)).status).toBe("removed");
    });
  });
});
