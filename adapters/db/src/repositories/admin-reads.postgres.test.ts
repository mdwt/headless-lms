import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import { runMigrations } from "../migrate.js";
import { DrizzleEntitlementsRepository } from "./entitlements.js";
import { DrizzleDiscussionRepository } from "./discussion.js";
import { DrizzleContentRepository } from "./content.js";
import { DrizzleAdminRepository } from "./admin.js";
import { DrizzleOrganizationsRepository } from "./organizations.js";
import type { StudentSort } from "@headless-lms/core/organizations";
import { adminReportsOn } from "./testing.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("admin reads on Postgres", () => {
  let pool: pg.Pool;
  let entitlementsRepo: DrizzleEntitlementsRepository;
  let discussion: DrizzleDiscussionRepository;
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

    async function lessonTitles(courseIds?: string[]) {
      const found = await content.listActivities(org, courseIds ? { courseIds } : {}, ["title"]);
      return Object.fromEntries(
        found.map((activity) => [
          activity.id,
          String((activity.settings as { title?: string } | null)?.title ?? ""),
        ]),
      );
    }

    it("count every status and the reported comments on the given lessons", async () => {
      const titles = await lessonTitles([course]);
      await expect(discussion.commentCounts(org, Object.keys(titles))).resolves.toEqual({
        pending: 1,
        published: 2,
        removed: 1,
        reported: 1,
      });
      await expect(discussion.commentCounts(org, [lessons[1]!])).resolves.toEqual({
        pending: 0,
        published: 0,
        removed: 1,
        reported: 0,
      });
      await expect(discussion.commentCounts(org, [])).resolves.toEqual({
        pending: 0,
        published: 0,
        removed: 0,
        reported: 0,
      });
    });

    it("list rows and the total of the filter, nothing else", async () => {
      const titles = await lessonTitles([course]);
      const removed = await discussion.listComments(
        org,
        { page: 1, pageSize: 20, courseId: course, status: "removed" },
        titles,
      );
      expect(Object.keys(removed).sort()).toEqual(["page", "pageSize", "rows", "total"]);
      expect(removed.total).toBe(1);
      const reported = await discussion.listComments(
        org,
        { page: 1, pageSize: 1, courseId: course, reported: true },
        titles,
      );
      expect(reported.total).toBe(1);
      const searched = await discussion.listComments(
        org,
        { page: 1, pageSize: 20, courseId: course, search: "clay", sort: "createdAt" },
        titles,
      );
      expect(searched.rows.map((row) => row.body)).toEqual([
        "How wet should the clay be?",
        "Buy cheap clay here",
      ]);
    });
  });

  describe("community moderation counts", () => {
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

    it("counts each space's pending posts, flagged posts once each, and flagged comments", async () => {
      const ids = Object.values(spaces);
      const [pending, flaggedPosts, flaggedComments] = await Promise.all([
        discussion.pendingPostCounts(org, ids),
        discussion.flaggedPostCounts(org, ids),
        discussion.flaggedCommentCounts(org, ids),
      ]);
      expect(pending).toEqual({ [spaces.general]: 1, [spaces.advanced]: 2 });
      expect(flaggedPosts).toEqual({ [spaces.general]: 1 });
      expect(flaggedComments).toEqual({ [spaces.general]: 1 });
    });
  });

  describe("rows that point at content", () => {
    it("give a bundle's items their type and title, a page at a time", async () => {
      const other = genId("bundle");
      await pool.query("insert into bundles (org_id, id, name) values ($1, $2, 'Empty Pass')", [
        org,
        other,
      ]);
      await content.addBundleItem(org, bundle, course);
      await content.addBundleItem(org, bundle, download);
      const page = await content.listBundles(org, { page: 1, pageSize: 20, sort: "name" });
      expect(page.rows.map((row) => row.name)).toEqual(["Empty Pass", "Studio Pass"]);
      expect(page.rows.map((row) => row.itemCount)).toEqual([0, 2]);
      expect(page.rows[0]).not.toHaveProperty("items");
      const first = await content.listBundleItemPage(org, bundle, { page: 1, pageSize: 1 });
      const second = await content.listBundleItemPage(org, bundle, { page: 2, pageSize: 1 });
      expect(first.total).toBe(2);
      expect(
        [...first.rows, ...second.rows].map(({ contentId, type, title }) => ({
          contentId,
          type,
          title,
        })),
      ).toEqual([
        { contentId: course, type: "course", title: "Wheel Throwing" },
        { contentId: download, type: "download", title: "Glaze Recipes" },
      ]);
      const empty = await content.listBundleItemPage(org, other, { page: 1, pageSize: 20 });
      expect(empty).toEqual({ rows: [], total: 0, page: 1, pageSize: 20 });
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
      const orgs = new DrizzleOrganizationsRepository(drizzle(pool));
      const student = await orgs.studentPage(org, {
        page: 1,
        pageSize: 1,
        students: false,
        memberRoleKey: "member",
        id: people.oliver,
      });
      expect(student?.rows[0]?.assignments.map((item) => [item.contentType, item.title])).toEqual([
        ["course", "Wheel Throwing"],
        ["community", "Potters Circle"],
      ]);
      const team = await orgs.teamPage(org, {
        memberRoleKey: "member",
        page: 1,
        pageSize: 100,
        sort: { field: "status", direction: "asc" },
        roleNames: [],
      });
      const oliver = team.rows.find((row) => row.profile.id === people.oliver);
      expect(
        oliver?.items.map((item) => [item.contentType, item.contentId, item.roleKey]).sort(),
      ).toEqual([
        ["community", community, "instructor"],
        ["course", course, "instructor"],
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
      const reports = adminReportsOn(drizzle(pool));
      const page = await reports.grants.listCourseLearners(
        glazing,
        { page: 1, pageSize: 20, sort: "name" },
        reports.organizations.systemActor(org),
      );
      expect(page?.rows.map((row) => row.firstName)).toEqual(["Oliver", "Sophie"]);
      const summary = await reports.admin.courseSummary(
        glazing,
        reports.organizations.systemActor(org),
      );
      expect(summary.learners).toEqual({ active: 2, expired: 0, revoked: 0 });
    });
  });

  describe("student pages", () => {
    it("sort by the progress, last activity and grant count each row shows", async () => {
      const reports = adminReportsOn(drizzle(pool));
      const system = reports.organizations.systemActor(org);
      const progress = async (orgUserId: string, lesson: string, done: boolean, at: string) =>
        pool.query(
          `insert into progress_records (org_id, id, org_user_id, target_type, target_id, completed_at, updated_at)
           values ($1, $2, $3, 'activity', $4, $5, $6)
           on conflict do nothing`,
          [org, genId("progress"), orgUserId, lesson, done ? at : null, at],
        );
      await pool.query(
        `insert into entitlements (org_id, id, org_user_id, content_id, status, source)
         values ($1, $2, $3, $4, 'active', 'manual')
         on conflict do nothing`,
        [org, genId("entitlement"), people.emma, course],
      );
      await progress(people.emma, lessons[0]!, true, "2026-06-01T09:00:00Z");
      await progress(people.emma, lessons[1]!, true, "2026-06-02T09:00:00Z");
      await progress(people.sophie, lessons[0]!, false, "2026-06-05T09:00:00Z");
      const value = {
        "-avgProgress": (row: { avgProgress: number }) => row.avgProgress,
        "-entitlementCount": (row: { entitlementCount: number }) => row.entitlementCount,
        "-lastActivityAt": (row: { lastActivityAt: string | null }) =>
          row.lastActivityAt ? Date.parse(row.lastActivityAt) : -Infinity,
      };
      for (const [sort, of] of Object.entries(value) as [StudentSort, (row: never) => number][]) {
        const page = await reports.organizations.listStudents(
          { page: 1, pageSize: 20, sort },
          system,
        );
        const shown = page.rows.map((row) => of(row as never));
        expect(shown, sort).toEqual([...shown].sort((a, b) => b - a));
        expect(new Set(shown).size, sort).toBeGreaterThan(1);
      }
    });

    it("page the same rows in the same order one at a time as all at once, whatever the sort", async () => {
      const reports = adminReportsOn(drizzle(pool));
      const system = reports.organizations.systemActor(org);
      for (const sort of [
        "name",
        "-name",
        "email",
        "joinedAt",
        "-lastActivityAt",
        "-avgProgress",
        "entitlementCount",
      ] as const) {
        const all = await reports.organizations.listStudents(
          { page: 1, pageSize: 20, sort },
          system,
        );
        const single = [];
        for (let page = 1; page <= all.total; page++) {
          const one = await reports.organizations.listStudents({ page, pageSize: 1, sort }, system);
          single.push(...one.rows);
        }
        expect(single, sort).toEqual(all.rows);
        expect(all.rows.length, sort).toBe(all.total);
      }
    });
  });

  describe("download summary and space checks", () => {
    it("count the people with active access to a download, directly or through a bundle, once each", async () => {
      const repo = new DrizzleAdminRepository(drizzle(pool));
      const before = await repo.downloadAccessCount(org, download);
      const pass = genId("bundle");
      await pool.query("insert into bundles (org_id, id, name) values ($1, $2, 'Recipe Pass')", [
        org,
        pass,
      ]);
      await content.addBundleItem(org, pass, download);
      const grant = (
        orgUserId: string,
        target: { contentId: string | null; bundleId: string | null },
      ) =>
        entitlementsRepo.insert(org, { orgUserId, ...target, expiresAt: null, source: "manual" });
      await grant(people.oliver, { contentId: download, bundleId: null });
      await grant(people.oliver, { contentId: null, bundleId: pass });
      await grant(people.sophie, { contentId: null, bundleId: pass });
      const held = await pool.query(
        "select distinct org_user_id from content_access where org_id = $1 and content_id = $2",
        [org, download],
      );
      expect(held.rows.map((row) => row.org_user_id)).toEqual(
        expect.arrayContaining([people.oliver, people.sophie]),
      );
      await expect(repo.downloadAccessCount(org, download)).resolves.toBe(held.rowCount);
      expect(held.rowCount).toBeGreaterThanOrEqual(before ?? 0);
      await expect(repo.downloadAccessCount(org, genId("download"))).resolves.toBeNull();
    });

    it("count a download's ready files and their total size", async () => {
      const repo = new DrizzleAdminRepository(drizzle(pool));
      const empty = genId("download");
      await contentItem(empty, "download");
      await pool.query(
        "insert into downloads (org_id, id, title, slug) values ($1, $2, 'Empty Pack', $2)",
        [org, empty],
      );
      await expect(repo.downloadFileTotals(org, empty)).resolves.toEqual({ files: 0, size: 0 });
      const files = [
        { id: genId("asset"), size: 1500, status: "ready" },
        { id: genId("asset"), size: 2500, status: "ready" },
        { id: genId("asset"), size: 9000, status: "pending" },
      ];
      for (const [seq, file] of files.entries()) {
        await pool.query(
          "insert into assets (org_id, id, key, kind, filename, content_type, size, status, uploaded_by) values ($1, $2, $2, 'document', 'sheet.pdf', 'application/pdf', $3, $4, $5)",
          [org, file.id, file.size, file.status, people.oliver],
        );
        await pool.query(
          "insert into download_assets (org_id, id, download_id, asset_id, seq) values ($1, $2, $3, $4, $5)",
          [org, genId("downloadAsset"), empty, file.id, seq],
        );
      }
      await expect(repo.downloadFileTotals(org, empty)).resolves.toEqual({ files: 2, size: 4000 });
      await expect(repo.downloadFileTotals(org, genId("download"))).resolves.toBeNull();
    });

    it("count a community's spaces", async () => {
      await expect(content.countSpaces(org, community)).resolves.toBe(Object.keys(spaces).length);
      await expect(content.countSpaces(org, genId("community"))).resolves.toBe(0);
    });

    it("count a community's spaces and the people with active access to it, once each", async () => {
      const repo = new DrizzleAdminRepository(drizzle(pool));
      await expect(repo.communitySpaceCount(org, community)).resolves.toBe(
        Object.keys(spaces).length,
      );
      const club = genId("bundle");
      await pool.query("insert into bundles (org_id, id, name) values ($1, $2, 'Club Pass')", [
        org,
        club,
      ]);
      await content.addBundleItem(org, club, community);
      const grant = (
        orgUserId: string,
        target: { contentId: string | null; bundleId: string | null },
        expiresAt: Date | null = null,
      ) => entitlementsRepo.insert(org, { orgUserId, ...target, expiresAt, source: "manual" });
      await grant(people.emma, { contentId: community, bundleId: null });
      await grant(people.emma, { contentId: null, bundleId: club });
      await grant(people.sophie, { contentId: null, bundleId: club });
      await grant(
        people.oliver,
        { contentId: community, bundleId: null },
        new Date(Date.now() - 1000),
      );
      const held = await pool.query(
        "select distinct org_user_id from content_access where org_id = $1 and content_id = $2",
        [org, community],
      );
      expect(held.rows.map((row) => row.org_user_id)).toEqual(
        expect.arrayContaining([people.emma, people.sophie]),
      );
      expect(held.rows.map((row) => row.org_user_id)).not.toContain(people.oliver);
      await expect(repo.communityAccessCount(org, community)).resolves.toBe(held.rowCount);
      await expect(repo.communitySpaceCount(org, genId("community"))).resolves.toBeNull();
      await expect(repo.communityAccessCount(org, genId("community"))).resolves.toBeNull();
    });

    it("know a space only in its own community", async () => {
      const repo = new DrizzleOrganizationsRepository(drizzle(pool));
      const none = { org: [], item: [] };
      const members = (communityId: string, notInSpace: string) =>
        repo.communityMemberPage(org, communityId, {
          page: 1,
          pageSize: 20,
          notInSpace,
          openers: { readers: none, moderators: none },
        });
      await expect(members(community, spaces.general)).resolves.toMatchObject({ page: 1 });
      await expect(members(genId("community"), spaces.general)).resolves.toBeNull();
      await expect(members(community, genId("space"))).resolves.toBe("space");
    });
  });

  describe("role holders", () => {
    it("list each holder's assignment on the item", async () => {
      const roles = new DrizzleOrganizationsRepository(drizzle(pool));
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
      const none = { org: [], item: [] };
      const onCommunity = await roles.holderPage(org, community, {
        page: 1,
        pageSize: 100,
        sort: { field: "role", direction: "asc" },
        roleNames: [],
        readers: none,
      });
      expect(onCommunity.contentType).toBe("community");
      expect(onCommunity.rows.find((row) => row.profile.id === holder)).toMatchObject({
        roleKey: "moderator",
        contentId: community,
        contentType: "community",
        hasCommunityAccess: false,
        profile: { firstName: "Grace" },
      });
      const onDownload = await roles.holderPage(org, download, {
        page: 1,
        pageSize: 100,
        sort: { field: "role", direction: "asc" },
        roleNames: [],
        readers: none,
      });
      expect(onDownload.total).toBe(1);
      expect(
        onDownload.rows.map((row) => [row.profile.id, row.contentType, row.hasCommunityAccess]),
      ).toEqual([[holder, "download", null]]);
    });
  });

  describe("invited people", () => {
    it("keep their name and avatar hidden from the inviting org until they accept", async () => {
      const reports = adminReportsOn(drizzle(pool));
      const system = reports.organizations.systemActor(org);
      const owner = genId("user");
      const otherOrg = genId("organization");
      const userId = genId("user");
      const invited = genId("orgUser");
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
        const members = await reports.organizations.listCommunityMembers(
          community,
          { page: 1, pageSize: 100, search: "moore" },
          system,
        );
        const [profile] = await reports.organizations.getOrgUserProfilesByIds(org, [invited]);
        return {
          profile: [profile?.firstName ?? null, profile?.image ?? null],
          member: members?.rows.find((row) => row.id === invited)?.firstName ?? null,
        };
      };
      expect(await seen()).toEqual({
        profile: [null, null],
        member: null,
      });
      await pool.query("update org_users set status = 'active' where org_id = $1 and id = $2", [
        org,
        invited,
      ]);
      expect(await seen()).toEqual({
        profile: ["Isla", null],
        member: "Isla",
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
