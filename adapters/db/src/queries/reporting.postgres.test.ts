import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { communityAnalyticsSchema, overviewSchema } from "@headless-lms/core/schemas";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import { orgRoleSet } from "@headless-lms/core/organizations";
import { genId } from "@headless-lms/core/shared/id";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import { runMigrations } from "../migrate.js";
import { DbQueryError } from "../repositories/pg-errors.js";
import { DrizzleReportingQueries } from "./reporting.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("reporting queries on Postgres", () => {
  let pool: pg.Pool;
  let queries: DrizzleReportingQueries;
  const org = genId("organization");
  const elsewhere = genId("organization");
  const quiet = genId("organization");
  const scope: QueryScope = { orgId: org, viewerId: "ou_viewer" };
  const people = {
    sarah: genId("orgUser"),
    james: genId("orgUser"),
    emma: genId("orgUser"),
    tom: genId("orgUser"),
    lucy: genId("orgUser"),
    oliver: genId("orgUser"),
  };
  const outsider = genId("orgUser");
  const items = {
    wheel: genId("course"),
    glaze: genId("course"),
    kiln: genId("course"),
    recipes: genId("download"),
    circle: genId("community"),
    other: genId("community"),
    theirs: genId("community"),
  };
  const pass = genId("bundle");
  const spaces = { general: genId("space"), critique: genId("space"), theirs: genId("space") };
  const chats = { circle: genId("chat"), theirs: genId("chat") };

  async function person(orgId: string, orgUserId: string): Promise<void> {
    const userId = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [userId, `${userId}@test`]);
    await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
      orgId,
      orgUserId,
      userId,
    ]);
  }

  async function item(
    orgId: string,
    id: string,
    type: "course" | "download" | "community",
    status: "draft" | "published" = "published",
  ): Promise<void> {
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, $3)", [
      orgId,
      id,
      type,
    ]);
    const table = { course: "courses", download: "downloads", community: "communities" }[type];
    await pool.query(
      `insert into ${table} (org_id, id, title, slug, status) values ($1, $2, $2, $2, $3)`,
      [orgId, id, status],
    );
  }

  async function event(orgId: string, startsIn: string, status: string): Promise<void> {
    const id = genId("event");
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'event')", [
      orgId,
      id,
    ]);
    await pool.query(
      `insert into events (org_id, id, title, status, starts_at, ends_at, time_zone)
       values ($1, $2, 'Studio night', $3, now() + $4::interval, now() + $4::interval + interval '1 hour', 'UTC')`,
      [orgId, id, status, startsIn],
    );
  }

  async function grant(
    orgUserId: string,
    target: { contentId?: string; bundleId?: string },
    expiresIn: string | null,
    options: { revoked?: boolean; orgId?: string } = {},
  ): Promise<void> {
    await pool.query(
      `insert into entitlements (org_id, id, org_user_id, content_id, bundle_id, status, source, granted_at, expires_at, revoked_at)
       values ($1, $2, $3, $4, $5, $6, 'manual', '2020-03-01T09:00:00Z',
         case when $7::text is null then null else now() + $7::interval end,
         case when $6 = 'revoked' then now() end)`,
      [
        options.orgId ?? org,
        genId("entitlement"),
        orgUserId,
        target.contentId ?? null,
        target.bundleId ?? null,
        options.revoked ? "revoked" : "active",
        expiresIn,
      ],
    );
  }

  async function post(
    orgId: string,
    communityId: string,
    spaceId: string,
    orgUserId: string,
    age: string,
    status = "published",
  ): Promise<string> {
    const id = genId("post");
    await pool.query(
      `insert into posts (org_id, id, community_id, space_id, org_user_id, title, body, status, created_at)
       values ($1, $2, $3, $4, $5, 'Kiln day', 'Saturday', $6, now() - $7::interval)`,
      [orgId, id, communityId, spaceId, orgUserId, status, age],
    );
    return id;
  }

  async function comment(postId: string, orgUserId: string, age: string): Promise<string> {
    const id = genId("comment");
    await pool.query(
      `insert into comments (org_id, id, post_id, community_id, org_user_id, body, created_at)
       values ($1, $2, $3, $4, $5, 'Nice glaze', now() - $6::interval)`,
      [org, id, postId, items.circle, orgUserId, age],
    );
    return id;
  }

  async function message(
    orgId: string,
    communityId: string,
    chatId: string,
    orgUserId: string,
    age: string,
    deleted = false,
  ): Promise<string> {
    const id = genId("message");
    await pool.query(
      `insert into messages (org_id, id, community_id, chat_id, org_user_id, body, created_at, deleted_at)
       values ($1, $2, $3, $4, $5, 'hi', now() - $6::interval, case when $7 then now() end)`,
      [orgId, id, communityId, chatId, orgUserId, age, deleted],
    );
    return id;
  }

  const resolved = (resolvedBy: string | null) =>
    resolvedBy === null ? [null, null, null] : [new Date(), "dismissed", resolvedBy];

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    queries = new DrizzleReportingQueries(drizzle(pool), { roles: orgRoleSet() });
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    for (const id of [org, elsewhere, quiet]) {
      await pool.query(
        "insert into organizations (id, name, slug, created_by) values ($1, $1, $1, $2)",
        [id, owner],
      );
    }
    for (const id of Object.values(people)) {
      await person(org, id);
    }
    await person(elsewhere, outsider);

    await item(org, items.wheel, "course");
    await item(org, items.glaze, "course");
    await item(org, items.kiln, "course", "draft");
    await item(org, items.recipes, "download");
    await item(org, items.circle, "community");
    await item(org, items.other, "community");
    await item(elsewhere, items.theirs, "community");
    await pool.query("insert into bundles (org_id, id, name) values ($1, $2, 'Studio Pass')", [
      org,
      pass,
    ]);
    for (const contentId of [items.wheel, items.circle]) {
      await pool.query(
        "insert into bundle_items (org_id, bundle_id, content_id) values ($1, $2, $3)",
        [org, pass, contentId],
      );
    }

    await event(org, "2 days", "published");
    await event(org, "-30 minutes", "published");
    await event(org, "-2 days", "published");
    await event(org, "3 days", "draft");
    await event(org, "4 days", "canceled");
    await event(elsewhere, "2 days", "published");

    await grant(people.james, { contentId: items.circle }, null);
    await grant(people.james, { bundleId: pass }, "10 days");
    await grant(people.emma, { bundleId: pass }, null);
    await grant(people.tom, { contentId: items.circle }, "-5 days");
    await grant(people.tom, { contentId: items.wheel }, "13 days");
    await grant(people.lucy, { bundleId: pass }, "-2 days");
    await grant(people.lucy, { contentId: items.circle }, "-1 day");
    await grant(people.oliver, { contentId: items.recipes }, "20 days");
    await grant(people.oliver, { contentId: items.circle }, "-3 days", { revoked: true });
    await grant(people.sarah, { contentId: items.glaze }, "2 days", { revoked: true });
    await grant(people.sarah, { contentId: items.other }, "-1 day");
    await grant(outsider, { contentId: items.theirs }, "1 day", { orgId: elsewhere });

    await pool.query(
      "insert into spaces (org_id, id, community_id, name, seq) values ($1, $2, $3, 'General', 1), ($1, $4, $3, 'Critique', 2)",
      [org, spaces.general, items.circle, spaces.critique],
    );
    await pool.query(
      "insert into spaces (org_id, id, community_id, name, seq) values ($1, $2, $3, 'General', 1)",
      [elsewhere, spaces.theirs, items.theirs],
    );
    await pool.query(
      "insert into chats (org_id, id, community_id, kind) values ($1, $2, $3, 'group')",
      [org, chats.circle, items.circle],
    );
    await pool.query(
      "insert into chats (org_id, id, community_id, kind) values ($1, $2, $3, 'group')",
      [elsewhere, chats.theirs, items.theirs],
    );

    const fresh = await post(org, items.circle, spaces.general, people.james, "2 days");
    const old = await post(org, items.circle, spaces.critique, people.emma, "60 days");
    await post(org, items.circle, spaces.critique, people.tom, "1 day", "removed");
    const reply = await comment(old, people.lucy, "3 days");
    await comment(fresh, people.james, "1 day");
    await comment(old, people.sarah, "40 days");
    const sent = await message(org, items.circle, chats.circle, people.oliver, "10 days");
    await message(org, items.circle, chats.circle, people.emma, "90 days", true);
    await message(org, items.circle, chats.circle, people.emma, "45 days");
    await post(elsewhere, items.theirs, spaces.theirs, outsider, "1 day");
    const theirs = await message(elsewhere, items.theirs, chats.theirs, outsider, "1 day");

    for (const [postId, reporter, by] of [
      [fresh, people.emma, people.sarah],
      [old, people.tom, null],
    ] as const) {
      await pool.query(
        `insert into post_flags (org_id, id, post_id, org_user_id, reason, resolved_at, resolution, resolved_by)
         values ($1, $2, $3, $4, 'rude', $5, $6, $7)`,
        [org, genId("postFlag"), postId, reporter, ...resolved(by)],
      );
    }
    await pool.query(
      `insert into comment_flags (org_id, id, comment_id, org_user_id, reason, resolved_at, resolution, resolved_by)
       values ($1, $2, $3, $4, 'spam', $5, $6, $7)`,
      [org, genId("commentReport"), reply, people.james, ...resolved(people.sarah)],
    );
    await pool.query(
      `insert into message_flags (org_id, id, community_id, message_id, org_user_id, reason, resolved_at, resolution, resolved_by)
       values ($1, $2, $3, $4, $5, 'spam', $6, $7, $8)`,
      [org, genId("messageFlag"), items.circle, sent, people.james, ...resolved(null)],
    );
    await pool.query(
      `insert into message_flags (org_id, id, community_id, message_id, org_user_id, reason)
       values ($1, $2, $3, $4, $5, 'spam')`,
      [elsewhere, genId("messageFlag"), items.theirs, theirs, outsider],
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  describe("getOverview", () => {
    it("counts the organization's courses, people with access, expiring grants and upcoming events, as the schema says", async () => {
      const overview = await queries.getOverview(scope);

      expect(overviewSchema.parse(overview)).toEqual(overview);
      expect(overview).toEqual({
        publishedCourses: 2,
        draftCourses: 1,
        peopleWithAccess: 4,
        grantsExpiringSoon: 2,
        upcomingEvents: 2,
      });
    });

    it("answers an organization with nothing in it with zeros", async () => {
      expect(await queries.getOverview({ orgId: quiet, viewerId: "ou_viewer" })).toEqual({
        publishedCourses: 0,
        draftCourses: 0,
        peopleWithAccess: 0,
        grantsExpiringSoon: 0,
        upcomingEvents: 0,
      });
    });

    it("reads one organization only", async () => {
      expect(await queries.getOverview({ orgId: elsewhere, viewerId: outsider })).toEqual({
        publishedCourses: 0,
        draftCourses: 0,
        peopleWithAccess: 1,
        grantsExpiringSoon: 1,
        upcomingEvents: 1,
      });
    });
  });

  describe("getCommunityAnalytics", () => {
    it("counts the community's members, activity, moderation and lapsed grants, as the schema says", async () => {
      const analytics = await queries.getCommunityAnalytics(items.circle, scope);

      expect(communityAnalyticsSchema.parse(analytics)).toEqual(analytics);
      expect(analytics).toEqual({
        communityId: items.circle,
        memberCount: 2,
        activeMembers: 4,
        messagesSent: 3,
        flagsRaised: 4,
        flagsResolved: 2,
        lapsedGrantHolders: 2,
        renewedGrantHolders: 0,
      });
    });

    it("counts a lapsed holder who still holds another active grant as lapsed and renewed", async () => {
      await grant(people.tom, { bundleId: pass }, null);
      try {
        expect(await queries.getCommunityAnalytics(items.circle, scope)).toMatchObject({
          memberCount: 3,
          lapsedGrantHolders: 2,
          renewedGrantHolders: 1,
        });
      } finally {
        await pool.query(
          "delete from entitlements where org_id = $1 and org_user_id = $2 and bundle_id = $3",
          [org, people.tom, pass],
        );
      }
    });

    it("counts a person whose two grants lapsed once, and leaves out a grant that lapsed before the window", async () => {
      await grant(people.sarah, { contentId: items.circle }, "-40 days");
      try {
        const analytics = await queries.getCommunityAnalytics(items.circle, scope);
        expect(analytics).toMatchObject({ lapsedGrantHolders: 2, renewedGrantHolders: 0 });
        const lucyLapsed = await pool.query<{ n: number }>(
          `select count(*)::int as n from entitlements
           where org_id = $1 and org_user_id = $2 and expires_at < now()`,
          [org, people.lucy],
        );
        expect(lucyLapsed.rows[0]?.n).toBe(2);
      } finally {
        await pool.query(
          "delete from entitlements where org_id = $1 and org_user_id = $2 and content_id = $3 and expires_at < now() - interval '30 days'",
          [org, people.sarah, items.circle],
        );
      }
    });

    it("does not count the posts, comments and messages whose author was removed from the organization", async () => {
      const orphan = genId("post");
      await pool.query(
        `insert into posts (org_id, id, community_id, space_id, org_user_id, title, body, status, created_at)
         values ($1, $2, $3, $4, null, 'Kiln day', 'Saturday', 'published', now() - interval '1 day')`,
        [org, orphan, items.circle, spaces.general],
      );
      await pool.query(
        `insert into comments (org_id, id, post_id, community_id, org_user_id, body, created_at)
         values ($1, $2, $3, $4, null, 'Nice glaze', now() - interval '1 day')`,
        [org, genId("comment"), orphan, items.circle],
      );
      const left = genId("message");
      await pool.query(
        `insert into messages (org_id, id, community_id, chat_id, org_user_id, body, created_at)
         values ($1, $2, $3, $4, null, 'hi', now() - interval '1 day')`,
        [org, left, items.circle, chats.circle],
      );
      try {
        expect(await queries.getCommunityAnalytics(items.circle, scope)).toMatchObject({
          activeMembers: 4,
          messagesSent: 4,
        });
      } finally {
        await pool.query("delete from messages where id = $1", [left]);
        await pool.query("delete from comments where post_id = $1", [orphan]);
        await pool.query("delete from posts where id = $1", [orphan]);
      }
    });

    it("answers a community with no activity with zeros", async () => {
      expect(await queries.getCommunityAnalytics(items.other, scope)).toEqual({
        communityId: items.other,
        memberCount: 0,
        activeMembers: 0,
        messagesSent: 0,
        flagsRaised: 0,
        flagsResolved: 0,
        lapsedGrantHolders: 1,
        renewedGrantHolders: 0,
      });
    });

    it("answers not found for a community the organization does not have", async () => {
      for (const id of [genId("community"), items.theirs]) {
        await expect(queries.getCommunityAnalytics(id, scope)).rejects.toBeInstanceOf(
          NotFoundError,
        );
      }
    });

    it("fails with a DbQueryError that leaves out the bind parameters", async () => {
      const error = await queries
        .getCommunityAnalytics("cmy_private\u0000value", scope)
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(DbQueryError);
      expect((error as DbQueryError).message).not.toContain("private");
      expect((error as DbQueryError).message).not.toContain(org);
    });

    it("reads one organization only", async () => {
      expect(
        await queries.getCommunityAnalytics(items.theirs, { orgId: elsewhere, viewerId: outsider }),
      ).toEqual({
        communityId: items.theirs,
        memberCount: 1,
        activeMembers: 1,
        messagesSent: 1,
        flagsRaised: 1,
        flagsResolved: 0,
        lapsedGrantHolders: 0,
        renewedGrantHolders: 0,
      });
    });
  });
});
