import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { createFileUrls } from "@headless-lms/core/assets";
import { commentsQueryAccess, type CommentsQueries } from "@headless-lms/core/discussion";
import { actorWith, orgRoleSet } from "@headless-lms/core/organizations";
import { commentModerationItemSchema, commentListItemSchema } from "@headless-lms/core/schemas";
import type { Actor } from "@headless-lms/core/shared/actor";
import { ForbiddenError, NotFoundError } from "@headless-lms/core/shared/errors";
import { genId } from "@headless-lms/core/shared/id";
import { guardQueries, type GuardedQueries } from "@headless-lms/core/shared/queries";
import type { CommentListItem, ListCommentsQuery } from "@headless-lms/core/types";
import { runMigrations } from "../../migrate.js";
import { DrizzleCommentsQueries } from "./comments.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("comments queries on Postgres", () => {
  let pool: pg.Pool;
  let queries: GuardedQueries<CommentsQueries>;
  const org = genId("organization");
  const elsewhere = genId("organization");
  const run = genId("user").slice(-8).toLowerCase();
  const emailOf = (name: string) => `${name}.${run}@example.com`;
  const fileUrls = createFileUrls((key) => `https://cdn.test/${key}`);
  const people = {
    sarah: genId("orgUser"),
    james: genId("orgUser"),
    emma: genId("orgUser"),
    oliver: genId("orgUser"),
    liam: genId("orgUser"),
    isla: genId("orgUser"),
    noah: genId("orgUser"),
    ruby: genId("orgUser"),
    nina: genId("orgUser"),
  };
  const outsider = genId("orgUser");
  const courses = { basics: genId("course"), grammar: genId("course"), silent: genId("course") };
  const foreignCourse = genId("course");
  const activities = {
    greetings: genId("activity"),
    numbers: genId("activity"),
    plain: genId("activity"),
    verbs: genId("activity"),
    intro: genId("activity"),
  };
  const foreignActivity = genId("activity");
  const cohort = genId("community");
  const spaces = { lounge: genId("space"), clinic: genId("space") };
  const posts = { welcome: genId("post"), notes: genId("post"), held: genId("post") };
  const photo = genId("asset");
  const ids = {
    c1: genId("comment"),
    c1a: genId("comment"),
    c1b: genId("comment"),
    c2: genId("comment"),
    c3: genId("comment"),
    c3a: genId("comment"),
    c4: genId("comment"),
    c5: genId("comment"),
    c5a: genId("comment"),
    c6: genId("comment"),
    n1: genId("comment"),
    g1: genId("comment"),
    g2: genId("comment"),
    p1: genId("comment"),
    p1a: genId("comment"),
    p2: genId("comment"),
    p3: genId("comment"),
    p4: genId("comment"),
    i1: genId("comment"),
  };
  const foreignComment = genId("comment");
  const lessonComments = ["c1", "c1a", "c1b", "c2", "c3", "c3a", "c4", "c5", "c5a", "c6", "n1"];
  let owner: string;

  const as = {
    sarah: actorWith({
      id: people.sarah,
      orgId: org,
      content: { [courses.basics]: ["courses:moderate"] },
    }),
    james: actorWith({ id: people.james, orgId: org }),
    emma: actorWith({ id: people.emma, orgId: org }),
    oliver: actorWith({ id: people.oliver, orgId: org }),
    liam: actorWith({
      id: people.liam,
      orgId: org,
      content: { [cohort]: ["communities:moderate"] },
    }),
    isla: actorWith({ id: people.isla, orgId: org }),
    noah: actorWith({ id: people.noah, orgId: org }),
    ruby: actorWith({
      id: people.ruby,
      orgId: org,
      content: { [cohort]: ["communities:moderate"] },
    }),
    courseModerator: actorWith({ id: people.oliver, orgId: org, org: ["courses:moderate"] }),
    everyModerator: actorWith({
      id: people.oliver,
      orgId: org,
      org: ["courses:moderate", "communities:moderate", "communities:read"],
    }),
    outsider: actorWith({
      id: outsider,
      orgId: elsewhere,
      org: ["courses:moderate", "communities:moderate", "communities:read"],
    }),
  };

  const labelOf = (id: string) =>
    Object.entries(ids).find(([, value]) => value === id)?.[0] ?? `unknown ${id}`;
  const labels = (rows: CommentListItem[]) => rows.map((row) => labelOf(row.id));
  const at = (time: string) => `2026-02-01T${time}:00Z`;

  async function person(
    orgId: string,
    orgUserId: string,
    name: string,
    names: [string, string],
    status: "active" | "invited" = "active",
  ): Promise<string> {
    const userId = genId("user");
    await pool.query(
      "insert into users (id, external_id, email, first_name, last_name) values ($1, $2, $3, $4, $5)",
      [userId, `ba_${userId}`, emailOf(name), names[0], names[1]],
    );
    await pool.query(
      "insert into org_users (org_id, id, user_id, status) values ($1, $2, $3, $4)",
      [orgId, orgUserId, userId, status],
    );
    return userId;
  }

  async function role(orgUserId: string, roleKey: string, on: [string, string]): Promise<void> {
    await pool.query(
      `insert into role_assignments (org_id, id, org_user_id, role_key, content_id, content_type, assigned_by)
       values ($1, $2, $3, $4, $5, $6, 'system')`,
      [org, genId("roleAssignment"), orgUserId, roleKey, on[0], on[1]],
    );
  }

  async function course(
    orgId: string,
    id: string,
    title: string,
    comments?: Record<string, boolean>,
  ): Promise<string> {
    const moduleId = genId("module");
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'course')", [
      orgId,
      id,
    ]);
    await pool.query(
      "insert into courses (org_id, id, title, slug, status) values ($1, $2, $3, $2, 'published')",
      [orgId, id, title],
    );
    await pool.query(
      "insert into modules (org_id, id, course_id, title, seq) values ($1, $2, $3, 'Week 1', 1)",
      [orgId, moduleId, id],
    );
    if (comments) {
      await pool.query(
        "insert into settings (org_id, namespace, scope_id, value) values ($1, 'content', $2, $3)",
        [orgId, id, JSON.stringify({ transcriptDownloads: true, comments })],
      );
    }
    return moduleId;
  }

  async function activity(
    orgId: string,
    id: string,
    courseId: string,
    moduleId: string,
    seq: number,
    settings: Record<string, unknown> | null,
  ): Promise<void> {
    await pool.query(
      "insert into activities (org_id, id, module_id, course_id, seq, settings) values ($1, $2, $3, $4, $5, $6)",
      [orgId, id, moduleId, courseId, seq, settings === null ? null : JSON.stringify(settings)],
    );
  }

  async function grant(orgUserId: string, contentId: string): Promise<void> {
    await pool.query(
      `insert into entitlements (org_id, id, org_user_id, content_id, status, source)
       values ($1, $2, $3, $4, 'active', 'manual')`,
      [org, genId("entitlement"), orgUserId, contentId],
    );
  }

  async function post(
    id: string,
    spaceId: string,
    author: string,
    title: string,
    status: "published" | "pending",
  ): Promise<void> {
    await pool.query(
      `insert into posts (org_id, id, community_id, space_id, org_user_id, title, body, status, published_at)
       values ($1, $2, $3, $4, $5, $6, 'Body', $7, case when $7 = 'published' then now() end)`,
      [org, id, cohort, spaceId, author, title, status],
    );
  }

  async function comment(
    id: string,
    on: { activityId: string } | { postId: string },
    author: string,
    body: string,
    time: string,
    fields: {
      parentId?: string;
      status?: "pending" | "published" | "removed";
      removedBy?: string;
      orgId?: string;
    } = {},
  ): Promise<void> {
    await pool.query(
      `insert into comments
         (org_id, id, activity_id, post_id, community_id, parent_id, org_user_id, body, status, removed_by, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)`,
      [
        fields.orgId ?? org,
        id,
        "activityId" in on ? on.activityId : null,
        "postId" in on ? on.postId : null,
        "postId" in on ? cohort : null,
        fields.parentId ?? null,
        author,
        body,
        fields.status ?? "published",
        fields.removedBy ?? null,
        at(time),
      ],
    );
  }

  async function reaction(commentId: string, orgUserId: string, emoji: string): Promise<void> {
    await pool.query(
      "insert into comment_reactions (org_id, comment_id, org_user_id, emoji) values ($1, $2, $3, $4)",
      [org, commentId, orgUserId, emoji],
    );
  }

  async function flag(
    commentId: string,
    orgUserId: string,
    reason: string,
    time: string,
    resolvedBy?: string,
  ): Promise<string> {
    const id = genId("commentReport");
    await pool.query(
      `insert into comment_flags (org_id, id, comment_id, org_user_id, reason, created_at, resolved_at, resolution, resolved_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        org,
        id,
        commentId,
        orgUserId,
        reason,
        at(time),
        resolvedBy ? at("23:00") : null,
        resolvedBy ? "dismissed" : null,
        resolvedBy ?? null,
      ],
    );
    return id;
  }

  async function mention(commentId: string, orgUserId: string, time: string): Promise<void> {
    await pool.query(
      "insert into mentions (org_id, item_type, item_id, org_user_id, created_at) values ($1, 'comment', $2, $3, $4)",
      [org, commentId, orgUserId, at(time)],
    );
  }

  function checked<Row extends CommentListItem>(rows: Row[]): Row[] {
    for (const row of rows) {
      expect(commentListItemSchema.parse(row)).toEqual(row);
    }
    return rows;
  }

  async function moderated(actor: Actor, query: Partial<ListCommentsQuery> = {}) {
    const page = await queries.listComments({ page: 1, pageSize: 50, ...query }, actor);
    for (const row of page.rows) {
      expect(commentModerationItemSchema.parse(row)).toEqual(row);
    }
    return page;
  }

  async function threadOn(activityId: string, actor: Actor, page = 1, pageSize = 20) {
    const found = await queries.listActivityComments(activityId, { page, pageSize }, actor);
    checked(found.rows);
    return found;
  }

  async function threadUnder(postId: string, actor: Actor) {
    const found = await queries.listPostComments(postId, { page: 1, pageSize: 20 }, actor);
    checked(found.rows);
    return found;
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    queries = guardQueries<CommentsQueries>(
      new DrizzleCommentsQueries(drizzle(pool), { roles: orgRoleSet(), fileUrls }),
      commentsQueryAccess,
    );
    owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    for (const [id, name] of [
      [org, "Spanish in 90 Days"],
      [elsewhere, "Glass School"],
    ] as const) {
      await pool.query(
        "insert into organizations (id, name, slug, created_by) values ($1, $2, $1, $3)",
        [id, name, owner],
      );
    }

    const sarah = await person(org, people.sarah, "sarah", ["Sarah", "Lee"]);
    await person(org, people.james, "james", ["James", "Park"]);
    await person(org, people.emma, "emma", ["Emma", "Stone"]);
    await person(org, people.oliver, "oliver", ["Oliver", "Reed"]);
    await person(org, people.liam, "liam", ["Liam", "Cole"]);
    await person(org, people.isla, "isla", ["Isla", "Moore"]);
    await person(org, people.noah, "noah", ["Noah", "Hill"]);
    await person(org, people.ruby, "ruby", ["Ruby", "Fox"]);
    await person(org, people.nina, "nina", ["Nina", "Voss"], "invited");
    await pool.query(
      "insert into invites (org_id, id, email, role, status, invited_by) values ($1, $2, $3, 'member', 'pending', $4)",
      [org, genId("invite"), emailOf("nina"), owner],
    );
    await person(elsewhere, outsider, "piper", ["Piper", "Glass"]);
    await pool.query(
      `insert into assets (org_id, id, key, kind, filename, content_type, status, uploaded_by)
       values ($1, $2, $2, 'image', 'me.png', 'image/png', 'ready', $3)`,
      [org, photo, people.sarah],
    );
    await pool.query(
      "insert into user_profiles (user_id, display_name, headline, image_asset_org_id, image_asset_id) values ($1, 'Profe Sarah', 'Founder', $2, $3)",
      [sarah, org, photo],
    );

    const basics = await course(org, courses.basics, "Spanish Basics", { enabled: true });
    const grammar = await course(org, courses.grammar, "Spanish Grammar", {
      enabled: true,
      threaded: false,
      requireReview: true,
      reactions: false,
    });
    const silent = await course(org, courses.silent, "Silent Reading");
    const foreign = await course(elsewhere, foreignCourse, "Glass Blowing", { enabled: true });
    await activity(org, activities.greetings, courses.basics, basics, 1, { title: "Greetings" });
    await activity(org, activities.numbers, courses.basics, basics, 2, {
      title: "Numbers",
      comments: "never",
    });
    await activity(org, activities.plain, courses.basics, basics, 3, null);
    await activity(org, activities.verbs, courses.grammar, grammar, 1, { title: "Verbs" });
    await activity(org, activities.intro, courses.silent, silent, 1, {
      title: "Intro",
      comments: "always",
    });
    await activity(elsewhere, foreignActivity, foreignCourse, foreign, 1, { title: "Furnace" });

    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'community')", [
      org,
      cohort,
    ]);
    await pool.query(
      "insert into communities (org_id, id, title, slug, status) values ($1, $2, 'Cohort', $2, 'published')",
      [org, cohort],
    );
    await pool.query(
      "insert into spaces (org_id, id, community_id, name, seq, access_rule) values ($1, $2, $3, 'Lounge', 1, 'all_members')",
      [org, spaces.lounge, cohort],
    );
    await pool.query(
      `insert into spaces (org_id, id, community_id, name, seq, access_rule, settings)
       values ($1, $2, $3, 'Clinic', 2, 'by_invite', '{"comments": true, "reactions": false, "requireReview": false}')`,
      [org, spaces.clinic, cohort],
    );
    await pool.query(
      `insert into space_members (org_id, id, community_id, space_id, org_user_id, status, source)
       values ($1, $2, $3, $4, $5, 'active', 'manual')`,
      [org, genId("spaceMember"), cohort, spaces.clinic, people.noah],
    );

    await role(people.sarah, "instructor", [courses.basics, "course"]);
    await role(people.liam, "moderator", [cohort, "community"]);
    await role(people.ruby, "moderator", [cohort, "community"]);
    await grant(people.james, courses.basics);
    await grant(people.james, courses.grammar);
    await grant(people.james, courses.silent);
    await grant(people.emma, courses.basics);
    await grant(people.liam, cohort);
    await grant(people.isla, cohort);
    await grant(people.noah, cohort);

    await post(posts.welcome, spaces.lounge, people.sarah, "Welcome", "published");
    await post(posts.notes, spaces.clinic, people.noah, "Clinic notes", "published");
    await post(posts.held, spaces.lounge, people.isla, "Held", "pending");

    const greetings = { activityId: activities.greetings };
    await comment(ids.c1, greetings, people.james, "When do we use usted?", "09:00");
    await comment(ids.c1a, greetings, people.sarah, "With people you do not know.", "09:10", {
      parentId: ids.c1,
    });
    await comment(ids.c1b, greetings, people.emma, "Never mind", "09:20", {
      parentId: ids.c1,
      status: "removed",
      removedBy: people.emma,
    });
    await comment(ids.c2, greetings, people.emma, "Is vosotros used?", "09:30", {
      status: "pending",
    });
    await comment(ids.c3, greetings, people.james, "Buy my course", "09:40", {
      status: "removed",
      removedBy: people.sarah,
    });
    await comment(ids.c3a, greetings, people.emma, "Not here please", "09:50", {
      parentId: ids.c3,
    });
    await comment(ids.c4, greetings, people.emma, "Posted by mistake", "10:00", {
      status: "removed",
      removedBy: people.emma,
    });
    await comment(ids.c5, greetings, people.james, "Withdrawn question", "10:10", {
      status: "removed",
      removedBy: people.james,
    });
    await comment(ids.c5a, greetings, people.emma, "I wondered too", "10:20", {
      parentId: ids.c5,
      status: "pending",
    });
    await comment(ids.c6, greetings, people.james, "Thanks all", "10:30");
    await comment(ids.n1, { activityId: activities.numbers }, people.james, "Counting", "11:00");
    await comment(ids.g1, { activityId: activities.verbs }, people.james, "Verb question", "11:10");
    await comment(ids.g2, { activityId: activities.verbs }, people.james, "Second verb", "11:20", {
      status: "pending",
    });
    await comment(ids.p1, { postId: posts.welcome }, people.isla, "Hello everyone", "12:00");
    await comment(ids.p1a, { postId: posts.welcome }, people.liam, "Welcome Isla", "12:10", {
      parentId: ids.p1,
    });
    await comment(ids.p2, { postId: posts.notes }, people.noah, "Clinic question", "12:20");
    await comment(ids.p3, { postId: posts.held }, people.isla, "Is this visible?", "12:40");
    await comment(ids.p4, { postId: posts.welcome }, people.noah, "Held reply", "12:50", {
      status: "pending",
    });
    await comment(ids.i1, { activityId: activities.intro }, people.nina, "Before joining", "08:00");
    await comment(foreignComment, { activityId: foreignActivity }, outsider, "Other org", "13:00", {
      orgId: elsewhere,
    });

    await reaction(ids.c1, people.emma, "👍");
    await reaction(ids.c1, people.sarah, "👍");
    await reaction(ids.c1, people.james, "🎉");
    await reaction(ids.c3, people.emma, "👍");
    await reaction(ids.g1, people.james, "👍");
    await reaction(ids.p2, people.noah, "👍");
    await reaction(ids.c6, people.sarah, "👍");
    await mention(ids.c1, people.sarah, "09:00");
    await mention(ids.c1, people.emma, "09:01");
    await mention(ids.c3, people.emma, "09:40");
    await flag(ids.c6, people.emma, "Off topic", "11:00");
    await flag(ids.c6, people.isla, "Old flag", "10:40", people.sarah);
    await flag(ids.p1, people.noah, "Rude", "12:30");
  });

  afterAll(async () => {
    await pool?.end();
  });

  describe("listActivityComments", () => {
    it("lists threads oldest first, each top-level comment followed by its replies", async () => {
      const page = await threadOn(activities.greetings, as.james);

      expect(labels(page.rows)).toEqual(["c1", "c1a", "c3", "c3a", "c6"]);
      expect(page.total).toBe(3);
      expect(page.rows.map((row) => row.parentId)).toEqual([null, ids.c1, null, ids.c3, null]);
      expect(page.rows.at(-1)).toMatchObject({ reactions: { "👍": 1 }, viewerReaction: null });
      expect(page.config).toEqual({
        enabled: true,
        threaded: true,
        requireReview: false,
        reactions: true,
      });
    });

    it("returns when a comment was edited, and null for one never edited", async () => {
      await pool.query("update comments set edited_at = $3 where org_id = $1 and id = $2", [
        org,
        ids.c1a,
        at("09:30"),
      ]);

      const page = await threadOn(activities.greetings, as.james);
      const edited = page.rows.find((row) => row.id === ids.c1a);
      const untouched = page.rows.find((row) => row.id === ids.c1);

      expect(edited?.editedAt).toEqual(new Date(at("09:30")));
      expect(untouched?.editedAt).toBeNull();
    });

    it("joins the author with their badge and email, the activity, reactions and mentions", async () => {
      const page = await threadOn(activities.greetings, as.james);
      const [question, answer] = page.rows;

      expect(question).toEqual({
        id: ids.c1,
        parentId: null,
        activity: {
          id: activities.greetings,
          title: "Greetings",
          courseId: courses.basics,
          courseTitle: "Spanish Basics",
        },
        post: null,
        author: {
          id: people.james,
          firstName: "James",
          lastName: "Park",
          displayName: "James Park",
          headline: null,
          image: null,
          imageAssetId: null,
          team: false,
          roleName: null,
        },
        body: "When do we use usted?",
        status: "published",
        removedBy: null,
        reactions: { "👍": 2, "🎉": 1 },
        viewerReaction: "🎉",
        mentions: [
          { orgUserId: people.sarah, name: "Profe Sarah" },
          { orgUserId: people.emma, name: "Emma Stone" },
        ],
        editedAt: null,
        createdAt: new Date(at("09:00")),
        updatedAt: new Date(at("09:00")),
      });
      const image = fileUrls.publicImage(org, people.sarah, photo);
      expect(answer?.author).toEqual({
        id: people.sarah,
        firstName: "Sarah",
        lastName: "Lee",
        displayName: "Profe Sarah",
        headline: "Founder",
        image,
        imageAssetId: photo,
        team: true,
        roleName: "Instructor",
      });
    });

    it("serves a removed top-level comment without its body while a reply the caller sees holds it", async () => {
      const forJames = await threadOn(activities.greetings, as.james);
      const forEmma = await threadOn(activities.greetings, as.emma);
      const removed = forJames.rows.find((row) => row.id === ids.c3);

      expect(removed).toMatchObject({
        status: "removed",
        body: null,
        reactions: {},
        viewerReaction: null,
        mentions: [],
        removedBy: { id: people.sarah, team: true, roleName: "Instructor" },
      });
      expect(labels(forEmma.rows)).toEqual(["c1", "c1a", "c2", "c3", "c3a", "c5", "c5a", "c6"]);
      expect(forEmma.total).toBe(5);
    });

    it("shows a moderator of the course every held comment, and a removed one without its body or flags", async () => {
      const page = await threadOn(activities.greetings, as.sarah);
      const byId = new Map(page.rows.map((row) => [row.id, row]));

      expect(labels(page.rows)).toEqual(["c1", "c1a", "c2", "c3", "c3a", "c5", "c5a", "c6"]);
      expect(byId.get(ids.c3)).toMatchObject({ body: null, mentions: [] });
      for (const row of page.rows) {
        expect(commentListItemSchema.parse(row)).toEqual(row);
        expect(row).not.toHaveProperty("flags");
        expect(row).not.toHaveProperty("authorEmail");
      }
    });

    it("pages by top-level comment and keeps the settings on an empty page", async () => {
      const first = await threadOn(activities.greetings, as.james, 1, 2);
      const second = await threadOn(activities.greetings, as.james, 2, 2);
      const past = await threadOn(activities.greetings, as.james, 3, 2);

      expect(labels(first.rows)).toEqual(["c1", "c1a", "c3", "c3a"]);
      expect(labels(second.rows)).toEqual(["c6"]);
      expect(past).toMatchObject({ rows: [], total: 3, page: 3, pageSize: 2 });
      expect(past.config.enabled).toBe(true);
    });

    it("resolves the settings from the course and the activity, and serves nothing while off", async () => {
      const never = await threadOn(activities.numbers, as.james);
      const always = await threadOn(activities.intro, as.james);
      const grammar = await threadOn(activities.verbs, as.james);
      const untitled = await threadOn(activities.plain, as.james);

      expect(never).toMatchObject({ rows: [], total: 0, config: { enabled: false } });
      expect(always.config).toEqual({
        enabled: false,
        threaded: true,
        requireReview: false,
        reactions: true,
      });
      expect(grammar.config).toEqual({
        enabled: true,
        threaded: false,
        requireReview: true,
        reactions: false,
      });
      expect(labels(grammar.rows)).toEqual(["g1", "g2"]);
      expect(grammar.rows[0]).toMatchObject({ reactions: {}, viewerReaction: null });
      expect(untitled).toMatchObject({ rows: [], total: 0, config: { enabled: true } });
    });

    it("holds back comments awaiting review from a moderator of another course", async () => {
      const elsewhereModerator = actorWith({
        id: people.james,
        orgId: org,
        content: { [courses.grammar]: ["courses:moderate"] },
      });
      const page = await threadOn(activities.greetings, elsewhereModerator);

      expect(labels(page.rows)).toEqual(["c1", "c1a", "c3", "c3a", "c6"]);
      expect(page.rows.find((row) => row.id === ids.c3)).toMatchObject({ body: null });
    });

    it("opens to a grant or courses:read on the course and to nobody else", async () => {
      const reader = actorWith({
        id: people.emma,
        orgId: org,
        content: { [courses.grammar]: ["courses:read"] },
      });
      const page = await threadOn(activities.verbs, reader);

      expect(labels(page.rows)).toEqual(["g1"]);
      for (const [activityId, actor] of [
        [activities.verbs, as.emma],
        [activities.greetings, as.oliver],
        [foreignActivity, as.james],
        [activities.greetings, as.outsider],
        ["act_missing", as.james],
      ] as const) {
        await expect(threadOn(activityId, actor)).rejects.toBeInstanceOf(NotFoundError);
      }
    });
  });

  describe("a lesson that is not published", () => {
    async function hidden<T>(statement: string, restore: string, check: () => Promise<T>) {
      await pool.query(statement, [org, courses.basics, activities.greetings]);
      try {
        return await check();
      } finally {
        await pool.query(restore, [org, courses.basics, activities.greetings]);
      }
    }
    const reader = () =>
      actorWith({ id: people.emma, orgId: org, content: { [courses.basics]: ["courses:read"] } });
    const sees = async (actor: Actor) => {
      const thread = await threadOn(activities.greetings, actor).then(
        (page) => page.total,
        () => null,
      );
      const one = await queries.getComment(ids.c1, actor).then(
        (row) => row.id,
        () => null,
      );
      return { thread, one };
    };

    it("hides its comments from a grant holder while the course is a draft", async () => {
      const seen = await hidden(
        "update courses set status = 'draft' where org_id = $1 and id = $2 and $3::text is not null",
        "update courses set status = 'published' where org_id = $1 and id = $2 and $3::text is not null",
        async () => ({ james: await sees(as.james), reader: await sees(reader()) }),
      );

      expect(seen.james).toEqual({ thread: null, one: null });
      expect(seen.reader.one).toBe(ids.c1);
      expect(seen.reader.thread).toBeGreaterThan(0);
      expect((await sees(as.james)).one).toBe(ids.c1);
    });

    it("hides its comments from a grant holder while the activity is unpublished", async () => {
      const seen = await hidden(
        `update activities set settings = settings || '{"published": false}'
         where org_id = $1 and course_id = $2 and id = $3`,
        `update activities set settings = settings - 'published'
         where org_id = $1 and course_id = $2 and id = $3`,
        async () => ({ james: await sees(as.james), reader: await sees(reader()) }),
      );

      expect(seen.james).toEqual({ thread: null, one: null });
      expect(seen.reader.one).toBe(ids.c1);
    });
  });

  describe("listPostComments", () => {
    it("lists a post's threads with the post, the community badge, the author's email and no flags for a member", async () => {
      const page = await threadUnder(posts.welcome, as.isla);
      const [hello, reply] = page.rows;

      expect(labels(page.rows)).toEqual(["p1", "p1a"]);
      expect(page).toMatchObject({ total: 1, page: 1, pageSize: 20 });
      expect(hello).toMatchObject({
        activity: null,
        post: { id: posts.welcome, title: "Welcome", spaceId: spaces.lounge, communityId: cohort },
      });
      expect(reply).toMatchObject({
        parentId: ids.p1,
        author: { id: people.liam, team: true, roleName: "Moderator" },
      });
    });

    it("lists a comment awaiting review for its author and a moderator of the community only", async () => {
      const forAuthor = await threadUnder(posts.welcome, as.noah);
      const forModerator = await threadUnder(posts.welcome, as.liam);
      const forMember = await threadUnder(posts.welcome, as.isla);

      expect(labels(forAuthor.rows)).toEqual(["p1", "p1a", "p4"]);
      expect(labels(forModerator.rows)).toEqual(["p1", "p1a", "p4"]);
      expect(forModerator.total).toBe(2);
      expect(labels(forMember.rows)).toEqual(["p1", "p1a"]);
      expect(forMember.total).toBe(1);
    });

    it("takes reactions from the post and its space", async () => {
      const page = await threadUnder(posts.notes, as.noah);

      expect(labels(page.rows)).toEqual(["p2"]);
      expect(page.rows[0]).toMatchObject({ reactions: {}, viewerReaction: null });
    });

    it("answers 404 for a post the caller cannot see", async () => {
      const held = await threadUnder(posts.held, as.isla);

      expect(labels(held.rows)).toEqual(["p3"]);
      for (const [postId, actor] of [
        [posts.notes, as.isla],
        [posts.held, as.noah],
        [posts.welcome, as.ruby],
        [posts.welcome, as.james],
        [posts.welcome, as.outsider],
        ["pst_missing", as.isla],
      ] as const) {
        await expect(threadUnder(postId, actor)).rejects.toBeInstanceOf(NotFoundError);
      }
    });
  });

  describe("getComment", () => {
    it("reads one comment in the shape of a list row", async () => {
      const page = await threadOn(activities.greetings, as.james);
      const [found] = checked([await queries.getComment(ids.c1, as.james)]);

      expect(found).toEqual(page.rows[0]);
    });

    it("serves a held comment to its author and a moderator only", async () => {
      await expect(queries.getComment(ids.c2, as.emma)).resolves.toMatchObject({
        status: "pending",
      });
      await expect(queries.getComment(ids.c2, as.sarah)).resolves.toMatchObject({ id: ids.c2 });
      await expect(queries.getComment(ids.c2, as.james)).rejects.toBeInstanceOf(NotFoundError);
    });

    it("serves a comment on an activity with discussion off to its author and a moderator only", async () => {
      await expect(queries.getComment(ids.n1, as.james)).resolves.toMatchObject({ id: ids.n1 });
      await expect(queries.getComment(ids.n1, as.sarah)).resolves.toMatchObject({ id: ids.n1 });
      await expect(queries.getComment(ids.n1, as.emma)).rejects.toBeInstanceOf(NotFoundError);
    });

    it("serves a removed comment without its body to everyone, moderators included", async () => {
      for (const actor of [as.james, as.sarah]) {
        await expect(queries.getComment(ids.c4, actor)).resolves.toMatchObject({
          status: "removed",
          body: null,
          removedBy: { id: people.emma },
        });
      }
    });

    it("answers 404 where the caller cannot open the course or see the post", async () => {
      await expect(queries.getComment(ids.p3, as.isla)).resolves.toMatchObject({ id: ids.p3 });
      await expect(queries.getComment(ids.p2, as.noah)).resolves.toMatchObject({ id: ids.p2 });
      await expect(queries.getComment(ids.p3, as.liam)).resolves.toMatchObject({ id: ids.p3 });
      for (const [commentId, actor] of [
        [ids.c1, as.oliver],
        [ids.g1, as.emma],
        [ids.p3, as.noah],
        [ids.p2, as.isla],
        [ids.p2, as.ruby],
        [ids.c1, as.outsider],
        [foreignComment, as.james],
        ["cmt_missing", as.james],
      ] as const) {
        await expect(queries.getComment(commentId, actor)).rejects.toBeInstanceOf(NotFoundError);
      }
    });
  });

  describe("listComments", () => {
    it("lists the comments of the courses the caller moderates, newest first, with the totals", async () => {
      const page = await moderated(as.sarah);

      expect(labels(page.rows)).toEqual([...lessonComments].reverse());
      expect(page).toMatchObject({ total: 11, page: 1, pageSize: 50 });
      expect(page.counts).toEqual({ pending: 2, published: 5, removed: 4, flagged: 1 });
    });

    it("keeps the body and mentions of a removed comment and the open flags", async () => {
      const page = await moderated(as.sarah);
      const byId = new Map(page.rows.map((row) => [row.id, row]));

      expect(byId.get(ids.c3)).toMatchObject({
        status: "removed",
        body: "Buy my course",
        mentions: [{ orgUserId: people.emma, name: "Emma Stone" }],
        removedBy: { id: people.sarah },
        activity: { id: activities.greetings, title: "Greetings", courseId: courses.basics },
        flags: [],
      });
      expect(byId.get(ids.c6)?.flags).toEqual([
        {
          id: expect.any(String),
          reporter: expect.objectContaining({ id: people.emma, displayName: "Emma Stone" }),
          reason: "Off topic",
          createdAt: new Date(at("11:00")),
        },
      ]);
      for (const row of page.rows) {
        expect(commentModerationItemSchema.parse(row)).toEqual(row);
      }
      expect(byId.get(ids.c1)?.authorEmail).toBe(emailOf("james"));
      expect(byId.get(ids.c1)).toMatchObject({
        reactions: { "👍": 2, "🎉": 1 },
        viewerReaction: "👍",
      });
    });

    it("filters by status and by open flags without changing the totals", async () => {
      const pending = await moderated(as.sarah, { status: "pending" });
      const flagged = await moderated(as.sarah, { flagged: true });
      const unflagged = await moderated(as.sarah, { flagged: false });
      const both = await moderated(as.sarah, { status: "removed", flagged: true });

      expect(labels(pending.rows)).toEqual(["c5a", "c2"]);
      expect(pending.total).toBe(2);
      expect(labels(flagged.rows)).toEqual(["c6"]);
      expect(unflagged.total).toBe(10);
      expect(both).toMatchObject({ rows: [], total: 0 });
      for (const page of [pending, flagged, unflagged, both]) {
        expect(page.counts).toEqual({ pending: 2, published: 5, removed: 4, flagged: 1 });
      }
    });

    it("filters by activity, author, course and text, and counts within them", async () => {
      const numbers = await moderated(as.sarah, { activityId: activities.numbers });
      const emma = await moderated(as.sarah, { orgUserId: people.emma });
      const usted = await moderated(as.sarah, { search: " USTED " });
      const grammar = await moderated(as.sarah, { courseId: courses.grammar });
      const basics = await moderated(as.courseModerator, { courseId: courses.basics });

      expect(labels(numbers.rows)).toEqual(["n1"]);
      expect(numbers.counts).toEqual({ pending: 0, published: 1, removed: 0, flagged: 0 });
      expect(labels(emma.rows)).toEqual(["c5a", "c4", "c3a", "c2", "c1b"]);
      expect(emma.counts).toEqual({ pending: 2, published: 1, removed: 2, flagged: 0 });
      expect(labels(usted.rows)).toEqual(["c1"]);
      expect(grammar).toMatchObject({
        rows: [],
        total: 0,
        counts: { pending: 0, published: 0, removed: 0, flagged: 0 },
      });
      expect(basics.total).toBe(11);
    });

    it("matches the author's first, last and full name but not their email", async () => {
      const first = await moderated(as.sarah, { search: " EMM " });
      const last = await moderated(as.sarah, { search: "stone" });
      const full = await moderated(as.sarah, { search: "emma stone" });
      const email = await moderated(as.sarah, { search: emailOf("emma") });

      expect(labels(first.rows)).toEqual(["c5a", "c4", "c3a", "c2", "c1b"]);
      expect(labels(last.rows)).toEqual(labels(first.rows));
      expect(labels(full.rows)).toEqual(labels(first.rows));
      expect(email.total).toBe(0);
    });

    it("sorts by date, status and the title of what the comment is on", async () => {
      const oldest = await moderated(as.sarah, { sort: "createdAt" });
      const byStatus = await moderated(as.sarah, { sort: "status" });
      const byTitle = await moderated(as.everyModerator, { sort: "title" });
      const byTitleDown = await moderated(as.everyModerator, { sort: "-title" });
      await pool.query("update comments set updated_at = $3 where org_id = $1 and id = $2", [
        org,
        ids.c1a,
        at("20:00"),
      ]);
      const changed = await moderated(as.sarah, { sort: "-updatedAt" });
      const unchanged = await moderated(as.sarah, { sort: "updatedAt" });

      expect(labels(oldest.rows)).toEqual(lessonComments);
      expect(byStatus.rows.map((row) => row.status)).toEqual([
        ...Array<string>(2).fill("pending"),
        ...Array<string>(5).fill("published"),
        ...Array<string>(4).fill("removed"),
      ]);
      const titles = byTitle.rows.map((row) => row.activity?.title ?? row.post?.title);
      expect([...new Set(titles)]).toEqual([
        "Clinic notes",
        "Greetings",
        "Held",
        "Intro",
        "Numbers",
        "Verbs",
        "Welcome",
      ]);
      expect(byTitleDown.rows[0]?.post?.title).toBe("Welcome");
      expect(labels(changed.rows)[0]).toBe("c1a");
      expect(labels(unchanged.rows).at(-1)).toBe("c1a");
    });

    it("pages in SQL", async () => {
      const second = await moderated(as.sarah, { page: 2, pageSize: 4 });
      const past = await moderated(as.sarah, { page: 9, pageSize: 4 });

      expect(labels(second.rows)).toEqual(["c4", "c3a", "c3", "c2"]);
      expect(second).toMatchObject({ total: 11, page: 2, pageSize: 4 });
      expect(past).toMatchObject({ rows: [], total: 11 });
      expect(past.counts.published).toBe(5);
    });

    it("covers every course for an org-wide moderator and the posts a community moderator can see", async () => {
      const everyCourse = await moderated(as.courseModerator);
      const community = await moderated(as.liam);
      const withoutGrant = await moderated(as.ruby);
      const everything = await moderated(as.everyModerator);
      const oneCommunity = await moderated(as.everyModerator, { communityId: cohort });

      expect(labels(everyCourse.rows)).toEqual([
        "g2",
        "g1",
        ...[...lessonComments].reverse(),
        "i1",
      ]);
      expect(labels(community.rows)).toEqual(["p4", "p3", "p2", "p1a", "p1"]);
      expect(community.counts).toEqual({ pending: 1, published: 4, removed: 0, flagged: 1 });
      expect(community.rows.find((row) => row.id === ids.p1)?.flags).toMatchObject([
        { reason: "Rude", reporter: { id: people.noah } },
      ]);
      expect(withoutGrant).toMatchObject({ rows: [], total: 0 });
      expect(everything.total).toBe(19);
      expect(labels(oneCommunity.rows)).toEqual(["p4", "p3", "p2", "p1a", "p1"]);
    });

    it("shows an invited author without names or photo", async () => {
      const page = await moderated(as.courseModerator, { activityId: activities.intro });

      expect(page.rows).toMatchObject([
        {
          id: ids.i1,
          author: {
            id: people.nina,
            firstName: null,
            lastName: null,
            displayName: null,
            image: null,
            team: false,
            roleName: null,
          },
        },
      ]);
    });

    it("refuses a caller who moderates nothing", async () => {
      await expect(moderated(as.james)).rejects.toBeInstanceOf(ForbiddenError);
    });

    it("never crosses organizations", async () => {
      const here = await moderated(as.everyModerator);
      const there = await moderated(as.outsider);

      expect(here.rows.some((row) => row.id === foreignComment)).toBe(false);
      expect(there.rows.map((row) => row.id)).toEqual([foreignComment]);
      expect(there.counts).toEqual({ pending: 0, published: 1, removed: 0, flagged: 0 });
    });
  });
});
