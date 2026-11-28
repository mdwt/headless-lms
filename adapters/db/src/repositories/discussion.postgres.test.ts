import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import type { Comment, Post } from "@headless-lms/core/types";
import { runMigrations } from "../migrate.js";
import { DrizzleUnitOfWork } from "../unit-of-work.js";
import { DrizzleContentRepository } from "./content.js";
import { DrizzleDiscussionRepository } from "./discussion.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("DrizzleDiscussionRepository as one repository on Postgres", () => {
  let pool: pg.Pool;
  let repo: DrizzleDiscussionRepository;
  let content: DrizzleContentRepository;
  let uow: DrizzleUnitOfWork<{ discussion: DrizzleDiscussionRepository }>;
  const org = genId("organization");
  const course = genId("course");
  const otherCourse = genId("course");
  const community = genId("community");
  const space = genId("space");
  const lessons = { shaping: genId("activity"), centering: genId("activity") };
  const glazing = genId("activity");
  const sarah = genId("orgUser");
  const james = genId("orgUser");
  let clock = Date.parse("2026-11-20T09:00:00.000Z");
  const tick = () => new Date((clock += 1000));

  function post(over: Partial<Post> = {}): Post {
    const at = tick();
    return {
      orgId: org,
      id: genId("post"),
      communityId: community,
      spaceId: space,
      orgUserId: sarah,
      topicId: null,
      title: "Studio hours",
      body: "Open on Saturday",
      extra: {},
      coverAssetId: null,
      status: "published",
      scheduledAt: null,
      publishedAt: at,
      removedBy: null,
      pinned: false,
      commentsClosed: null,
      reactionsEnabled: null,
      createdAt: at,
      updatedAt: at,
      ...over,
    };
  }

  function comment(over: Partial<Comment>): Comment {
    const at = tick();
    return {
      id: genId("comment"),
      orgId: org,
      activityId: null,
      postId: null,
      communityId: null,
      parentId: null,
      orgUserId: sarah,
      body: "A question",
      status: "published",
      removedBy: null,
      createdAt: at,
      updatedAt: at,
      ...over,
    };
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url, max: 2 });
    const db = drizzle(pool);
    repo = new DrizzleDiscussionRepository(db);
    content = new DrizzleContentRepository(db);
    uow = new DrizzleUnitOfWork(db, (tx) => ({ discussion: new DrizzleDiscussionRepository(tx) }));
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    await pool.query(
      "insert into organizations (id, name, slug, owner_id) values ($1, 'Clay Works', $1, $2)",
      [org, owner],
    );
    for (const orgUserId of [sarah, james]) {
      const user = genId("user");
      await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@test`]);
      await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
        org,
        orgUserId,
        user,
      ]);
    }
    for (const [id, title] of [
      [course, "Wheel Throwing"],
      [otherCourse, "Glazes"],
    ] as const) {
      await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'course')", [
        org,
        id,
      ]);
      await pool.query(
        "insert into courses (org_id, id, title, slug, status) values ($1, $2, $3, $2, 'published')",
        [org, id, title],
      );
    }
    const module = genId("module");
    const otherModule = genId("module");
    await pool.query(
      "insert into modules (org_id, id, course_id, title, seq) values ($1, $2, $3, 'Basics', 1), ($1, $4, $5, 'Finish', 1)",
      [org, module, course, otherModule, otherCourse],
    );
    await pool.query(
      `insert into activities (org_id, id, module_id, course_id, seq, settings) values
         ($1, $2, $3, $4, 1, '{"title": "Shaping", "body": "long"}'),
         ($1, $5, $3, $4, 2, '{"title": "Centering"}'),
         ($1, $6, $7, $8, 1, '{"title": "Glazing"}')`,
      [org, lessons.shaping, module, course, lessons.centering, glazing, otherModule, otherCourse],
    );
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'community')", [
      org,
      community,
    ]);
    await pool.query(
      "insert into communities (org_id, id, title, slug) values ($1, $2, 'Potters Circle', $2)",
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

  it("writes a post, its comment, mentions, a follow and a digest run in one unit of work", async () => {
    const draft = post();
    const reply = comment({ postId: draft.id, communityId: community });
    await uow.run(async ({ discussion }) => {
      await discussion.insertPost(org, draft);
      await discussion.insertComment(org, reply);
      await discussion.syncMentions(org, "comment", reply.id, [james], reply.createdAt);
      await discussion.upsertSubscription(org, {
        orgId: org,
        orgUserId: james,
        itemType: "post",
        itemId: draft.id,
        state: "following",
        mutedUntil: null,
        createdAt: reply.createdAt,
      });
      await discussion.advanceDigestRun(org, community, reply.createdAt);
    });
    await expect(repo.findPost(org, draft.id)).resolves.toMatchObject({ id: draft.id });
    await expect(repo.commenterIds(org, { postId: draft.id })).resolves.toEqual([sarah]);
    await expect(repo.mentionsOfItem(org, "comment", reply.id)).resolves.toEqual([james]);
    await expect(repo.followerIds(org, draft.id)).resolves.toEqual([james]);
    await expect(repo.publishedCommentCounts(org, [draft.id])).resolves.toEqual({
      [draft.id]: 1,
    });
    const runs = await repo.listDigestRuns();
    expect(runs.find((run) => run.orgId === org && run.communityId === community)).toMatchObject({
      lastDueAt: reply.createdAt,
    });
  });

  it("keeps none of those writes when the unit of work fails", async () => {
    const draft = post({ title: "Never saved" });
    const reply = comment({ postId: draft.id, communityId: community });
    await expect(
      uow.run(async ({ discussion }) => {
        await discussion.insertPost(org, draft);
        await discussion.insertComment(org, reply);
        await discussion.syncMentions(org, "comment", reply.id, [james], reply.createdAt);
        throw new Error("stop");
      }),
    ).rejects.toThrow("stop");
    await expect(repo.findPost(org, draft.id)).resolves.toBeNull();
    await expect(repo.findComment(org, reply.id)).resolves.toBeNull();
    await expect(repo.mentionsOfItem(org, "comment", reply.id)).resolves.toEqual([]);
  });

  describe("lesson comment list", () => {
    let titles: Record<string, string>;

    beforeAll(async () => {
      await repo.insertComment(org, comment({ activityId: lessons.shaping, body: "Wet clay?" }));
      await repo.insertComment(
        org,
        comment({ activityId: lessons.centering, body: "Centering tips", status: "pending" }),
      );
      await repo.insertComment(org, comment({ activityId: glazing, body: "Which glaze?" }));
      const outline = await content.listActivities(org, { courseIds: [course] }, ["title"]);
      titles = Object.fromEntries(
        outline.map((activity) => [activity.id, (activity.settings as { title: string }).title]),
      );
    });

    it("projects only the asked settings of the asked courses' activities", async () => {
      const outline = await content.listActivities(org, { courseIds: [course] }, ["title"]);
      expect(
        outline.map((activity) => [activity.id, activity.courseId, activity.settings]),
      ).toEqual([
        [lessons.shaping, course, { title: "Shaping" }],
        [lessons.centering, course, { title: "Centering" }],
      ]);
      const byId = await content.listActivities(org, { ids: [glazing] }, ["title"]);
      expect(byId.map((activity) => activity.courseId)).toEqual([otherCourse]);
    });

    it("lists only the comments on the activities it is given", async () => {
      const page = await repo.listComments(org, { page: 1, pageSize: 20 }, titles);
      expect(page.rows.map((row) => row.body)).toEqual(["Centering tips", "Wet clay?"]);
      expect(page.total).toBe(2);
    });

    it("sorts by the titles it is given", async () => {
      const ascending = await repo.listComments(
        org,
        { page: 1, pageSize: 20, sort: "activityTitle" },
        titles,
      );
      expect(ascending.rows.map((row) => row.activityId)).toEqual([
        lessons.centering,
        lessons.shaping,
      ]);
      const descending = await repo.listComments(
        org,
        { page: 1, pageSize: 20, sort: "-activityTitle" },
        { ...titles, [glazing]: "Glazing" },
      );
      expect(descending.rows.map((row) => row.activityId)).toEqual([
        lessons.shaping,
        glazing,
        lessons.centering,
      ]);
    });
  });

  describe("lesson comment threads", () => {
    const threads: Record<string, Comment> = {};

    beforeAll(async () => {
      const on = { activityId: glazing };
      threads.first = await repo.insertComment(org, comment({ ...on, body: "Which kiln?" }));
      threads.held = await repo.insertComment(
        org,
        comment({ ...on, body: "Mine, held", status: "pending", orgUserId: james }),
      );
      threads.second = await repo.insertComment(org, comment({ ...on, body: "Cone 6?" }));
      threads.reply = await repo.insertComment(
        org,
        comment({ ...on, parentId: threads.second.id, body: "Yes", orgUserId: james }),
      );
      threads.gone = await repo.insertComment(
        org,
        comment({ ...on, body: "Spam", status: "removed" }),
      );
      threads.third = await repo.insertComment(org, comment({ ...on, body: "Glaze thickness" }));
    });

    it("pages the activity's top-level comments oldest first, each with its replies", async () => {
      const query = { page: 1, pageSize: 2, viewerId: sarah, seesHeld: false };
      const first = await repo.listCommentThreadsByActivity(org, glazing, query);
      expect(first.total).toBe(4);
      expect(first.rows.map((row) => row.body)).toEqual(["Which glaze?", "Which kiln?"]);
      const second = await repo.listCommentThreadsByActivity(org, glazing, { ...query, page: 2 });
      expect(second.rows.map((row) => row.body)).toEqual(["Cone 6?", "Glaze thickness", "Yes"]);
    });

    it("shows a held comment to its author and to moderators only", async () => {
      const page = { page: 1, pageSize: 20 };
      const author = await repo.listCommentThreadsByActivity(org, glazing, {
        ...page,
        viewerId: james,
        seesHeld: false,
      });
      expect(author.rows.map((row) => row.id)).toContain(threads.held!.id);
      const moderator = await repo.listCommentThreadsByActivity(org, glazing, {
        ...page,
        viewerId: sarah,
        seesHeld: true,
      });
      expect(moderator.total).toBe(5);
      expect(moderator.rows.map((row) => row.id)).not.toContain(threads.gone!.id);
    });

    it("searches the threads by the text of their comment or a reply the reader can read", async () => {
      const page = { page: 1, pageSize: 20, viewerId: sarah, seesHeld: false };
      const bodies = async (query: typeof page & { search?: string }) =>
        (await repo.listCommentThreadsByActivity(org, glazing, query)).rows.map((row) => row.body);
      expect(await bodies({ ...page, search: "GLAZE" })).toEqual([
        "Which glaze?",
        "Glaze thickness",
      ]);
      expect(await bodies({ ...page, search: "yes" })).toEqual(["Cone 6?", "Yes"]);
      expect(await bodies({ ...page, search: "spam" })).toEqual([]);
      expect(await bodies({ ...page, search: "held" })).toEqual([]);
      expect(await bodies({ ...page, viewerId: james, search: "held" })).toEqual(["Mine, held"]);
      const found = await repo.listCommentThreadsByActivity(org, glazing, {
        ...page,
        search: "glaze",
      });
      expect(found.total).toBe(2);
    });

    it("sorts the threads newest first on request, replies still oldest first", async () => {
      const newest = await repo.listCommentThreadsByActivity(org, glazing, {
        page: 1,
        pageSize: 2,
        viewerId: sarah,
        seesHeld: false,
        sort: "-createdAt",
      });
      expect(newest.rows.map((row) => row.body)).toEqual(["Glaze thickness", "Cone 6?", "Yes"]);
      expect(newest.total).toBe(4);
    });

    it("counts the comments and replies a reader can read, removed ones never", async () => {
      expect(
        await repo.countActivityComments(org, glazing, { viewerId: sarah, seesHeld: false }),
      ).toBe(5);
      expect(
        await repo.countActivityComments(org, glazing, { viewerId: james, seesHeld: false }),
      ).toBe(6);
      expect(
        await repo.countActivityComments(org, glazing, { viewerId: sarah, seesHeld: true }),
      ).toBe(6);
    });
  });
});
