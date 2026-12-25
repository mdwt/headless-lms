import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import type { Comment, CommentFlag, Post, PostFlag } from "@headless-lms/core/types";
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
      editedAt: null,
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
      "insert into organizations (id, name, slug, created_by) values ($1, 'Clay Works', $1, $2)",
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

  it("deletes a post in a listed status with its comments, mentions and follows, and leaves any other post", async () => {
    const draft = post({ status: "draft", publishedAt: null });
    const reply = comment({ postId: draft.id, communityId: community });
    const live = post();
    await uow.run(async ({ discussion }) => {
      await discussion.insertPost(org, draft);
      await discussion.insertPost(org, live);
      await discussion.insertComment(org, reply);
      await discussion.syncMentions(org, "post", draft.id, [james], draft.createdAt);
      await discussion.upsertSubscription(org, {
        orgId: org,
        orgUserId: james,
        itemType: "post",
        itemId: draft.id,
        state: "following",
        mutedUntil: null,
        createdAt: draft.createdAt,
      });
    });
    await expect(repo.deletePost(org, live.id, ["draft", "scheduled"])).resolves.toBe(false);
    await expect(repo.findPost(org, live.id)).resolves.toMatchObject({ id: live.id });
    await expect(
      uow.run(({ discussion }) => discussion.deletePost(org, draft.id, ["draft", "scheduled"])),
    ).resolves.toBe(true);
    await expect(repo.findPost(org, draft.id)).resolves.toBeNull();
    await expect(repo.findComment(org, reply.id)).resolves.toBeNull();
    await expect(repo.mentionsOfItem(org, "post", draft.id)).resolves.toEqual([]);
    await expect(repo.followerIds(org, draft.id)).resolves.toEqual([]);
  });

  it("projects only the asked settings of the asked courses' activities", async () => {
    const outline = await content.listActivities(org, { courseIds: [course] }, ["title"]);
    expect(outline.map((activity) => [activity.id, activity.courseId, activity.settings])).toEqual([
      [lessons.shaping, course, { title: "Shaping" }],
      [lessons.centering, course, { title: "Centering" }],
    ]);
    const byId = await content.listActivities(org, { ids: [glazing] }, ["title"]);
    expect(byId.map((activity) => activity.courseId)).toEqual([otherCourse]);
  });

  it("stores when a comment was edited and leaves it null on a new comment", async () => {
    const question = comment({ activityId: lessons.shaping, body: "Wet clay?" });
    await expect(repo.insertComment(org, question)).resolves.toMatchObject({ editedAt: null });
    const editedAt = tick();

    await expect(
      repo.updateComment(org, question.id, { body: "Wet clay or dry?", editedAt }),
    ).resolves.toMatchObject({ body: "Wet clay or dry?", editedAt });
    await expect(repo.updateComment(org, question.id, { body: "Same" })).resolves.toMatchObject({
      editedAt,
    });
  });

  it("keeps one open flag per person on a comment and takes a new one once it is resolved", async () => {
    const question = comment({ activityId: lessons.shaping, body: "Wet clay?" });
    await repo.insertComment(org, question);
    const flag = (orgUserId: string, reason: string): CommentFlag => {
      const at = tick();
      return {
        id: genId("commentReport"),
        orgId: org,
        commentId: question.id,
        orgUserId,
        reason,
        resolvedAt: null,
        resolution: null,
        resolvedBy: null,
        createdAt: at,
        updatedAt: at,
      };
    };
    const first = flag(james, "Off topic");

    await expect(repo.insertCommentFlag(org, first)).resolves.toMatchObject({ id: first.id });
    await expect(repo.insertCommentFlag(org, flag(james, "Again"))).resolves.toBeNull();
    await expect(repo.findOpenCommentFlag(org, question.id, sarah)).resolves.toBeNull();
    await repo.resolveCommentFlags(org, question.id, {
      resolvedAt: tick(),
      resolvedBy: sarah,
      resolution: "dismissed",
    });
    await expect(repo.findOpenCommentFlag(org, question.id, james)).resolves.toBeNull();
    const again = flag(james, "Once more");
    await expect(repo.insertCommentFlag(org, again)).resolves.toMatchObject({ id: again.id });
    await expect(repo.insertCommentFlag(org, flag(james, "And again"))).resolves.toBeNull();
    await expect(repo.findOpenCommentFlag(org, question.id, james)).resolves.toMatchObject({
      id: again.id,
      reason: "Once more",
      resolution: null,
    });
  });

  it("keeps one open flag per person on a post and takes a new one once it is resolved", async () => {
    const reported = post();
    await repo.insertPost(org, reported);
    const flag = (reason: string): PostFlag => {
      const at = tick();
      return {
        id: genId("postFlag"),
        orgId: org,
        postId: reported.id,
        orgUserId: james,
        reason,
        resolvedAt: null,
        resolution: null,
        resolvedBy: null,
        createdAt: at,
        updatedAt: at,
      };
    };
    const first = flag("Spam");
    await expect(repo.insertPostFlag(org, first)).resolves.toMatchObject({ id: first.id });
    await expect(repo.insertPostFlag(org, flag("Again"))).resolves.toBeNull();
    await repo.resolvePostFlags(org, reported.id, {
      resolvedAt: tick(),
      resolvedBy: sarah,
      resolution: "dismissed",
    });
    const again = flag("Still spam");
    await expect(repo.insertPostFlag(org, again)).resolves.toMatchObject({ id: again.id });
    await expect(repo.findOpenPostFlag(org, reported.id, james)).resolves.toMatchObject({
      id: again.id,
    });
  });
});
