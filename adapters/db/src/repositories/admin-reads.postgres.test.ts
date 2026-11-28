import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import { runMigrations } from "../migrate.js";
import { DrizzleEntitlementsRepository } from "./entitlements.js";
import { DrizzleDiscussionRepository } from "./discussion.js";
import { DrizzlePostRepository } from "./posts.js";
import { DrizzleContentRepository } from "./content.js";
import { DrizzleAdminRepository } from "./admin.js";
import { DrizzleMembersRepository } from "./members.js";
import { DrizzleRolesRepository } from "./roles.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("admin reads on Postgres", () => {
  let pool: pg.Pool;
  let entitlementsRepo: DrizzleEntitlementsRepository;
  let discussion: DrizzleDiscussionRepository;
  let postsRepo: DrizzlePostRepository;
  let content: DrizzleContentRepository;
  const org = genId("organization");
  const course = genId("course");
  const download = genId("download");
  const event = genId("contentEvent");
  const community = genId("community");
  const bundle = genId("bundle");
  const module = genId("module");
  const lessons = [genId("activity"), genId("activity")];
  const spaces = { general: genId("space"), advanced: genId("space"), quiet: genId("space") };
  const people = {
    emma: genId("orgUser"),
    oliver: genId("orgUser"),
    sophie: genId("orgUser"),
  };

  async function contentItem(id: string, type: string): Promise<void> {
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, $3)", [
      org,
      id,
      type,
    ]);
  }

  async function comment(
    activityId: string,
    body: string,
    status: "pending" | "published" | "removed",
  ): Promise<string> {
    const id = genId("comment");
    await pool.query(
      `insert into comments (org_id, id, activity_id, org_user_id, body, status, removed_by)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [org, id, activityId, people.emma, body, status, status === "removed" ? people.oliver : null],
    );
    return id;
  }

  async function post(spaceId: string, status: "pending" | "published"): Promise<string> {
    const id = genId("post");
    await pool.query(
      `insert into posts (org_id, id, community_id, space_id, org_user_id, title, body, status)
       values ($1, $2, $3, $4, $5, 'Question', 'Body', $6)`,
      [org, id, community, spaceId, people.emma, status],
    );
    return id;
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    const db = drizzle(pool);
    entitlementsRepo = new DrizzleEntitlementsRepository(db);
    discussion = new DrizzleDiscussionRepository(db);
    postsRepo = new DrizzlePostRepository(db);
    content = new DrizzleContentRepository(db);
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    await pool.query(
      "insert into organizations (id, name, slug, owner_id) values ($1, 'Pottery School', $1, $2)",
      [org, owner],
    );
    for (const [name, orgUserId] of Object.entries(people)) {
      const user = genId("user");
      await pool.query("insert into users (id, email, first_name) values ($1, $2, $3)", [
        user,
        `${name}.${org}@test`,
        name[0]!.toUpperCase() + name.slice(1),
      ]);
      await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
        org,
        orgUserId,
        user,
      ]);
    }
    await contentItem(course, "course");
    await pool.query(
      "insert into courses (org_id, id, title, slug, status) values ($1, $2, 'Wheel Throwing', $2, 'published')",
      [org, course],
    );
    await contentItem(download, "download");
    await pool.query(
      "insert into downloads (org_id, id, title, slug) values ($1, $2, 'Glaze Recipes', $2)",
      [org, download],
    );
    await contentItem(event, "event");
    await pool.query(
      `insert into events (org_id, id, title, starts_at, ends_at, time_zone, status)
       values ($1, $2, 'Open Studio Night', now(), now() + interval '2 hours', 'UTC', 'canceled')`,
      [org, event],
    );
    await contentItem(community, "community");
    await pool.query(
      "insert into communities (org_id, id, title, slug) values ($1, $2, 'Potters Circle', $2)",
      [org, community],
    );
    await pool.query("insert into bundles (org_id, id, name) values ($1, $2, 'Studio Pass')", [
      org,
      bundle,
    ]);
    await pool.query(
      "insert into modules (org_id, id, course_id, title, seq) values ($1, $2, $3, 'Basics', 1)",
      [org, module, course],
    );
    for (const [i, lesson] of lessons.entries()) {
      await pool.query(
        "insert into activities (org_id, id, module_id, course_id, seq) values ($1, $2, $3, $4, $5)",
        [org, lesson, module, course, i + 1],
      );
    }
    for (const [i, space] of Object.values(spaces).entries()) {
      await pool.query(
        "insert into spaces (org_id, id, community_id, name, seq) values ($1, $2, $3, $4, $5)",
        [org, space, community, `Space ${i + 1}`, i + 1],
      );
    }
  });

  afterAll(async () => {
    await pool?.end();
  });

  describe("revoke date", () => {
    it("sets the revoke date on revoke and clears it when the grant is given again", async () => {
      const granted = await entitlementsRepo.insert(org, {
        orgUserId: people.sophie,
        contentId: download,
        bundleId: null,
        expiresAt: null,
        source: "manual",
      });
      expect(granted.revokedAt).toBeNull();
      const before = Date.now();
      const revoked = await entitlementsRepo.revoke(org, granted.id);
      expect(revoked?.status).toBe("revoked");
      expect(revoked?.revokedAt?.getTime()).toBeGreaterThanOrEqual(before - 1000);
      const regranted = await entitlementsRepo.insert(org, {
        orgUserId: people.sophie,
        contentId: download,
        bundleId: null,
        expiresAt: null,
        source: "manual",
      });
      expect(regranted.id).toBe(granted.id);
      expect(regranted.status).toBe("active");
      expect(regranted.revokedAt).toBeNull();
    });

    it("backfills the revoke date of existing revoked grants from when the row last changed", async () => {
      const migration = readFileSync(
        new URL("../../drizzle/0026_entitlement_revoked_at.sql", import.meta.url),
        "utf8",
      );
      const backfill = migration
        .split("--> statement-breakpoint")
        .map((statement) => statement.trim())
        .find((statement) => statement.startsWith("UPDATE"));
      expect(backfill).toBeDefined();
      const revokedId = genId("entitlement");
      const activeId = genId("entitlement");
      const client = await pool.connect();
      try {
        await client.query("begin");
        await client.query(
          `insert into entitlements (org_id, id, org_user_id, content_id, status, source, updated_at)
           values ($1, $2, $3, $4, 'revoked', 'manual', '2026-04-02T10:00:00Z'),
                  ($1, $5, $6, $4, 'active', 'manual', '2026-04-03T10:00:00Z')`,
          [org, revokedId, people.emma, event, activeId, people.sophie],
        );
        await client.query(backfill!);
        const { rows } = await client.query<{ id: string; revoked_at: Date | null }>(
          "select id, revoked_at from entitlements where org_id = $1 and id = any($2)",
          [org, [revokedId, activeId]],
        );
        const byId = new Map(rows.map((row) => [row.id, row.revoked_at]));
        expect(byId.get(revokedId)?.toISOString()).toBe("2026-04-02T10:00:00.000Z");
        expect(byId.get(activeId)).toBeNull();
      } finally {
        await client.query("rollback");
        client.release();
      }
    });
  });

  describe("grant list rows", () => {
    it("carry the person and what the grant opens, bundles included", async () => {
      await entitlementsRepo.insert(org, {
        orgUserId: people.emma,
        contentId: course,
        bundleId: null,
        expiresAt: null,
        source: "manual",
      });
      await entitlementsRepo.insert(org, {
        orgUserId: people.emma,
        contentId: null,
        bundleId: bundle,
        expiresAt: null,
        source: "manual",
      });
      const page = await entitlementsRepo.list(
        org,
        { page: 1, pageSize: 20, orgUserId: people.emma, sort: "contentTitle" },
        { people: true },
      );
      expect(
        page.rows.map((row) => [row.firstName, row.email, row.target.type, row.target.title]),
      ).toEqual([
        ["Emma", `emma.${org}@test`, "bundle", "Studio Pass"],
        ["Emma", `emma.${org}@test`, "course", "Wheel Throwing"],
      ]);
    });

    it("page grants with the same grant date one at a time without repeats or gaps", async () => {
      const person = genId("orgUser");
      const userId = genId("user");
      await pool.query("insert into users (id, email) values ($1, $2)", [userId, `${userId}@test`]);
      await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
        org,
        person,
        userId,
      ]);
      for (const contentId of [course, download, event]) {
        await pool.query(
          `insert into entitlements (org_id, id, org_user_id, content_id, status, source, granted_at)
           values ($1, $2, $3, $4, 'active', 'manual', '2026-03-01T09:00:00Z')`,
          [org, genId("entitlement"), person, contentId],
        );
      }
      const seen = [];
      for (let page = 1; page <= 3; page++) {
        const one = await entitlementsRepo.list(
          org,
          { page, pageSize: 1, orgUserId: person, sort: "grantedAt" },
          { people: true },
        );
        seen.push(...one.rows.map((row) => row.id));
      }
      expect(new Set(seen).size).toBe(3);
      expect(seen).toEqual([...seen].sort());
    });

    it("leave the person out, and out of search, for a reader who may not see people", async () => {
      const hidden = await entitlementsRepo.list(
        org,
        { page: 1, pageSize: 20, orgUserId: people.emma, sort: "-email" },
        { people: false },
      );
      expect(hidden.rows).toHaveLength(2);
      expect(
        hidden.rows.every(
          (row) => row.firstName === null && row.lastName === null && row.email === null,
        ),
      ).toBe(true);
      const byName = await entitlementsRepo.list(
        org,
        { page: 1, pageSize: 20, orgUserId: people.emma, search: "emma" },
        { people: false },
      );
      expect(byName.total).toBe(0);
      const byTitle = await entitlementsRepo.list(
        org,
        { page: 1, pageSize: 20, orgUserId: people.emma, search: "wheel" },
        { people: false },
      );
      expect(byTitle.rows.map((row) => row.target.title)).toEqual(["Wheel Throwing"]);
    });
  });

  describe("comment counts", () => {
    beforeAll(async () => {
      await comment(lessons[0]!, "How wet should the clay be?", "pending");
      await comment(lessons[0]!, "Centering tips please", "published");
      const flagged = await comment(lessons[0]!, "Buy cheap clay here", "published");
      await comment(lessons[1]!, "Trimming question", "removed");
      await pool.query(
        "insert into comment_flags (org_id, id, comment_id, org_user_id, reason) values ($1, $2, $3, $4, 'spam')",
        [org, genId("commentReport"), flagged, people.oliver],
      );
    });

    it("count every status and the reported comments in scope, whatever status and reported are", async () => {
      const page = await discussion.listComments(org, {
        page: 1,
        pageSize: 20,
        courseId: course,
        status: "removed",
      });
      expect(page.total).toBe(1);
      expect(page.counts).toEqual({ pending: 1, published: 2, removed: 1, reported: 1 });
      const reported = await discussion.listComments(org, {
        page: 1,
        pageSize: 20,
        courseId: course,
        reported: true,
      });
      expect(reported.total).toBe(1);
      expect(reported.counts).toEqual(page.counts);
    });

    it("count only what the search and the lesson match", async () => {
      const searched = await discussion.listComments(org, {
        page: 1,
        pageSize: 20,
        courseId: course,
        search: "clay",
      });
      expect(searched.counts).toEqual({ pending: 1, published: 1, removed: 0, reported: 1 });
      const lesson = await discussion.listComments(org, {
        page: 1,
        pageSize: 20,
        activityId: lessons[1]!,
      });
      expect(lesson.counts).toEqual({ pending: 0, published: 0, removed: 1, reported: 0 });
    });
  });

  describe("community moderation queue", () => {
    beforeAll(async () => {
      await post(spaces.general, "pending");
      await post(spaces.advanced, "pending");
      await post(spaces.advanced, "pending");
      const flagged = await post(spaces.general, "published");
      for (const reporter of [people.oliver, people.sophie]) {
        await pool.query(
          "insert into post_flags (org_id, id, post_id, org_user_id, reason) values ($1, $2, $3, $4, 'rude')",
          [org, genId("postFlag"), flagged, reporter],
        );
      }
      const commentId = genId("comment");
      await pool.query(
        `insert into comments (org_id, id, post_id, community_id, org_user_id, body)
         values ($1, $2, $3, $4, $5, 'Off topic')`,
        [org, commentId, flagged, community, people.emma],
      );
      await pool.query(
        "insert into comment_flags (org_id, id, comment_id, org_user_id, reason) values ($1, $2, $3, $4, 'spam')",
        [org, genId("commentReport"), commentId, people.oliver],
      );
    });

    it("reads every space's queue at once, each flagged comment naming its space", async () => {
      const ids = Object.values(spaces);
      const [pending, flags, commentFlags] = await Promise.all([
        postsRepo.listPending(org, ids, 100),
        postsRepo.listOpenFlags(org, ids, 100),
        discussion.listOpenFlagsForSpaces(org, ids, 100),
      ]);
      expect(pending.map((row) => row.spaceId).sort()).toEqual(
        [spaces.general, spaces.advanced, spaces.advanced].sort(),
      );
      expect(flags).toHaveLength(2);
      expect(commentFlags.map((flag) => flag.comment.spaceId)).toEqual([spaces.general]);
      const onePerSpace = await postsRepo.listPending(org, ids, 1);
      expect(onePerSpace.map((row) => row.spaceId).sort()).toEqual(
        [spaces.general, spaces.advanced].sort(),
      );
      const [flagsPerSpace, commentFlagsPerSpace] = await Promise.all([
        postsRepo.listOpenFlags(org, ids, 1),
        discussion.listOpenFlagsForSpaces(org, ids, 1),
      ]);
      expect(flagsPerSpace).toHaveLength(1);
      expect(commentFlagsPerSpace).toHaveLength(1);
    });

    it("counts each space's pending posts, flagged posts once each, and flagged comments", async () => {
      const ids = Object.values(spaces);
      const [pending, flaggedPosts, flaggedComments] = await Promise.all([
        postsRepo.pendingCounts(org, ids),
        postsRepo.flaggedPostCounts(org, ids),
        discussion.flaggedCommentCounts(org, ids),
      ]);
      expect(pending).toEqual({ [spaces.general]: 1, [spaces.advanced]: 2 });
      expect(flaggedPosts).toEqual({ [spaces.general]: 1 });
      expect(flaggedComments).toEqual({ [spaces.general]: 1 });
    });
  });

  describe("content across types", () => {
    it("lists every type by title, searched", async () => {
      const all = await content.listContent(org, { page: 1, pageSize: 20 }, [
        { type: "course" },
        { type: "download" },
        { type: "community" },
        { type: "event" },
      ]);
      expect(all.total).toBe(4);
      expect(all.rows).toEqual([
        { id: download, type: "download", title: "Glaze Recipes", status: "draft" },
        { id: event, type: "event", title: "Open Studio Night", status: "canceled" },
        { id: community, type: "community", title: "Potters Circle", status: "draft" },
        { id: course, type: "course", title: "Wheel Throwing", status: "published" },
      ]);
      const searched = await content.listContent(
        org,
        { page: 1, pageSize: 20, search: "studio", sort: "-title" },
        [{ type: "course" }, { type: "event" }],
      );
      expect(searched.rows.map((row) => row.id)).toEqual([event]);
    });

    it("names a known set of items in one read", async () => {
      const named = await content.listContent(
        org,
        { page: 1, pageSize: 20, ids: [event, course, genId("course")] },
        [{ type: "course" }, { type: "download" }, { type: "community" }, { type: "event" }],
      );
      expect(named.rows.map((row) => [row.id, row.type, row.title])).toEqual([
        [event, "event", "Open Studio Night"],
        [course, "course", "Wheel Throwing"],
      ]);
      expect(named.total).toBe(2);
    });

    it("keeps each type to the ids it is limited to and pages the rest", async () => {
      const limited = await content.listContent(org, { page: 1, pageSize: 1 }, [
        { type: "course", ids: [course] },
        { type: "community", ids: [genId("community")] },
      ]);
      expect(limited.total).toBe(1);
      expect(limited.rows.map((row) => row.id)).toEqual([course]);
      const second = await content.listContent(org, { page: 2, pageSize: 2 }, [
        { type: "course" },
        { type: "download" },
        { type: "community" },
      ]);
      expect(second.total).toBe(3);
      expect(second.rows.map((row) => row.title)).toEqual(["Wheel Throwing"]);
    });
  });

  describe("rows that point at content", () => {
    it("give each bundle its items with their type and title", async () => {
      const other = genId("bundle");
      await pool.query("insert into bundles (org_id, id, name) values ($1, $2, 'Empty Pass')", [
        org,
        other,
      ]);
      await content.addBundleItem(org, bundle, course);
      await content.addBundleItem(org, bundle, download);
      const page = await content.listBundles(org, { page: 1, pageSize: 20, sort: "name" });
      expect(page.rows.map((row) => [row.name, row.items])).toEqual([
        ["Empty Pass", []],
        [
          "Studio Pass",
          [
            { contentId: course, type: "course", title: "Wheel Throwing" },
            { contentId: download, type: "download", title: "Glaze Recipes" },
          ],
        ],
      ]);
    });

    it("give each item role its title on students and on the team", async () => {
      const elsewhere = genId("organization");
      await pool.query(
        "insert into organizations (id, name, slug, owner_id) values ($1, 'Glass School', $1, (select owner_id from organizations where id = $2))",
        [elsewhere, org],
      );
      await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'course')", [
        elsewhere,
        course,
      ]);
      await pool.query(
        "insert into courses (org_id, id, title, slug) values ($1, $2, 'Glass Blowing', $2)",
        [elsewhere, course],
      );
      for (const [contentId, type] of [
        [course, "course"],
        [community, "community"],
      ] as const) {
        await pool.query(
          `insert into role_assignments (org_id, id, org_user_id, role_key, content_id, content_type, assigned_by)
           values ($1, $2, $3, 'instructor', $4, $5, 'system')`,
          [org, genId("roleAssignment"), people.oliver, contentId, type],
        );
      }
      const student = await new DrizzleAdminRepository(drizzle(pool)).getStudent(
        org,
        people.oliver,
      );
      expect(student?.items.map((item) => [item.contentType, item.title])).toEqual([
        ["course", "Wheel Throwing"],
        ["community", "Potters Circle"],
      ]);
      const team = await new DrizzleMembersRepository(drizzle(pool)).teamRows(org, "member");
      const oliver = team.find((row) => row.id === people.oliver);
      expect(
        oliver?.items.map((item) => [item.contentType, item.title, item.roleKey]).sort(),
      ).toEqual([
        ["community", "Potters Circle", "instructor"],
        ["course", "Wheel Throwing", "instructor"],
      ]);
    });
  });

  describe("course learners", () => {
    it("find people who hold the course directly or through a bundle", async () => {
      const glazing = genId("course");
      const pass = genId("bundle");
      await contentItem(glazing, "course");
      await pool.query(
        "insert into courses (org_id, id, title, slug) values ($1, $2, 'Glazing', $2)",
        [org, glazing],
      );
      await pool.query("insert into bundles (org_id, id, name) values ($1, $2, 'Glaze Pass')", [
        org,
        pass,
      ]);
      await content.addBundleItem(org, pass, glazing);
      const grant = (
        orgUserId: string,
        target: { contentId: string | null; bundleId: string | null },
      ) =>
        entitlementsRepo.insert(org, { orgUserId, ...target, expiresAt: null, source: "manual" });
      await grant(people.oliver, { contentId: glazing, bundleId: null });
      await grant(people.sophie, { contentId: null, bundleId: pass });
      const page = await new DrizzleAdminRepository(drizzle(pool)).courseLearners(org, glazing, {
        page: 1,
        pageSize: 20,
        sort: "name",
      });
      expect(page?.rows.map((row) => row.firstName)).toEqual(["Oliver", "Sophie"]);
      expect(page?.counts).toEqual({ active: 2, expired: 0, revoked: 0 });
    });
  });

  describe("student pages", () => {
    it("sort by the progress, last activity and grant count each row shows", async () => {
      const admin = new DrizzleAdminRepository(drizzle(pool));
      const progress = async (orgUserId: string, lesson: string, done: boolean, at: string) =>
        pool.query(
          `insert into progress_records (org_id, id, org_user_id, target_type, target_id, completed_at, updated_at)
           values ($1, $2, $3, 'activity', $4, $5, $6)
           on conflict do nothing`,
          [org, genId("progress"), orgUserId, lesson, done ? at : null, at],
        );
      await progress(people.emma, lessons[0]!, true, "2026-06-01T09:00:00Z");
      await progress(people.emma, lessons[1]!, true, "2026-06-02T09:00:00Z");
      await progress(people.sophie, lessons[0]!, false, "2026-06-05T09:00:00Z");
      const value = {
        "-avgProgress": (row: { avgProgress: number }) => row.avgProgress,
        "-entitlementCount": (row: { entitlementCount: number }) => row.entitlementCount,
        "-lastActiveAt": (row: { lastActiveAt: string | null }) =>
          row.lastActiveAt ? Date.parse(row.lastActiveAt) : -Infinity,
      };
      for (const [sort, of] of Object.entries(value)) {
        const page = await admin.listStudents(org, { page: 1, pageSize: 20, sort }, "member");
        const shown = page.rows.map((row) => of(row as never));
        expect(shown, sort).toEqual([...shown].sort((a, b) => b - a));
        expect(new Set(shown).size, sort).toBeGreaterThan(1);
      }
    });

    it("page the same rows in the same order one at a time as all at once, whatever the sort", async () => {
      const admin = new DrizzleAdminRepository(drizzle(pool));
      for (const sort of ["name", "-lastActiveAt", "-avgProgress", "entitlementCount"]) {
        const all = await admin.listStudents(org, { page: 1, pageSize: 20, sort }, "member");
        const single = [];
        for (let page = 1; page <= all.total; page++) {
          const one = await admin.listStudents(org, { page, pageSize: 1, sort }, "member");
          single.push(...one.rows);
        }
        expect(single, sort).toEqual(all.rows);
        expect(all.rows.length, sort).toBe(all.total);
      }
    });
  });

  describe("role holders", () => {
    it("carry each holder's profile and, on a community, whether they can open it", async () => {
      const roles = new DrizzleRolesRepository(drizzle(pool));
      const holder = genId("orgUser");
      const userId = genId("user");
      await pool.query("insert into users (id, email, first_name) values ($1, $2, 'Grace')", [
        userId,
        `grace.${org}@test`,
      ]);
      await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
        org,
        holder,
        userId,
      ]);
      for (const [contentId, type] of [
        [community, "community"],
        [download, "download"],
      ] as const) {
        await pool.query(
          `insert into role_assignments (org_id, id, org_user_id, role_key, content_id, content_type, assigned_by)
           values ($1, $2, $3, 'moderator', $4, $5, 'system')`,
          [org, genId("roleAssignment"), holder, contentId, type],
        );
      }
      const before = await roles.holdersOn(org, community);
      expect(before.find((row) => row.orgUserId === holder)).toMatchObject({
        roleKey: "moderator",
        firstName: "Grace",
        email: `grace.${org}@test`,
        image: null,
        communityMember: false,
      });
      await entitlementsRepo.insert(org, {
        orgUserId: holder,
        contentId: community,
        bundleId: null,
        expiresAt: null,
        source: "manual",
      });
      const after = await roles.holdersOn(org, community);
      expect(after.find((row) => row.orgUserId === holder)?.communityMember).toBe(true);
      const onDownload = await roles.holdersOn(org, download);
      expect(onDownload.map((row) => [row.firstName, row.communityMember])).toEqual([
        ["Grace", null],
      ]);
    });
  });

  describe("invited people", () => {
    it("keep their name and avatar hidden from the inviting org until they accept", async () => {
      const admin = new DrizzleAdminRepository(drizzle(pool));
      const roles = new DrizzleRolesRepository(drizzle(pool));
      const owner = genId("user");
      const otherOrg = genId("organization");
      const userId = genId("user");
      const invited = genId("orgUser");
      const space = genId("space");
      await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
      await pool.query(
        "insert into organizations (id, name, slug, owner_id) values ($1, 'Clay Club', $1, $2)",
        [otherOrg, owner],
      );
      await pool.query(
        "insert into users (id, email, first_name, last_name, external_id) values ($1, $2, 'Isla', 'Moore', $3)",
        [userId, `isla.${org}@test`, `ext_${userId}`],
      );
      await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
        otherOrg,
        genId("orgUser"),
        userId,
      ]);
      await pool.query(
        "insert into org_users (org_id, id, user_id, status) values ($1, $2, $3, 'invited')",
        [org, invited, userId],
      );
      await pool.query(
        "insert into spaces (org_id, id, community_id, name, seq) values ($1, $2, $3, 'Invites', 9)",
        [org, space, community],
      );
      await pool.query(
        `insert into space_members (org_id, id, community_id, space_id, org_user_id, status, source)
         values ($1, $2, $3, $4, $5, 'invited', 'invite')`,
        [org, genId("spaceMember"), community, space, invited],
      );
      await pool.query(
        `insert into role_assignments (org_id, id, org_user_id, role_key, content_id, content_type, assigned_by)
         values ($1, $2, $3, 'moderator', $4, 'community', 'system')`,
        [org, genId("roleAssignment"), invited, community],
      );
      await entitlementsRepo.insert(org, {
        orgUserId: invited,
        contentId: community,
        bundleId: null,
        expiresAt: null,
        source: "manual",
      });

      const seen = async () => {
        const [grants, searched, roster, members, holders] = await Promise.all([
          entitlementsRepo.list(
            org,
            { page: 1, pageSize: 20, orgUserId: invited },
            { people: true },
          ),
          entitlementsRepo.list(
            org,
            { page: 1, pageSize: 20, orgUserId: invited, search: "moore" },
            { people: true },
          ),
          admin.spaceRoster(org, community, space, { page: 1, pageSize: 20, excluding: [] }),
          admin.communityMembers(org, community, { page: 1, pageSize: 100, search: "moore" }),
          roles.holdersOn(org, community),
        ]);
        const holder = holders.find((row) => row.orgUserId === invited);
        return {
          grant: grants.rows[0]?.firstName ?? null,
          searchedByName: searched.total,
          roster: [roster?.rows[0]?.firstName ?? null, roster?.rows[0]?.image ?? null],
          member: members?.rows.find((row) => row.id === invited)?.firstName ?? null,
          holder: [holder?.firstName ?? null, holder?.lastName ?? null],
        };
      };
      expect(await seen()).toEqual({
        grant: null,
        searchedByName: 0,
        roster: [null, null],
        member: null,
        holder: [null, null],
      });
      await pool.query("update org_users set status = 'active' where org_id = $1 and id = $2", [
        org,
        invited,
      ]);
      expect(await seen()).toEqual({
        grant: "Isla",
        searchedByName: 1,
        roster: ["Isla", null],
        member: "Isla",
        holder: ["Isla", "Moore"],
      });
    });
  });

  describe("space links", () => {
    it("carry the type and title of what they link to", async () => {
      await content.addSpaceLink(org, spaces.quiet, course);
      const detail = await content.addSpaceLink(org, spaces.quiet, download);
      expect(detail.links.map((link) => [link.contentId, link.type, link.title])).toEqual([
        [course, "course", "Wheel Throwing"],
        [download, "download", "Glaze Recipes"],
      ]);
      const read = await content.findSpace(org, spaces.quiet);
      expect(read?.links.map((link) => link.title)).toEqual(["Wheel Throwing", "Glaze Recipes"]);
    });
  });
});
