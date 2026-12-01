import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { createFileUrls } from "@headless-lms/core/assets";
import type { NotificationsScope } from "@headless-lms/core/automations";
import { orgRoleSet } from "@headless-lms/core/organizations";
import {
  notificationDetailSchema,
  notificationListItemSchema,
  notificationUnreadCountsSchema,
} from "@headless-lms/core/schemas";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import { genId } from "@headless-lms/core/shared/id";
import type { NotificationListItem, NotificationsQuery } from "@headless-lms/core/types";
import { runMigrations } from "../../migrate.js";
import { DrizzleAutomationsQueries } from "../automations.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("notification queries on Postgres", () => {
  let pool: pg.Pool;
  let queries: DrizzleAutomationsQueries;
  const org = genId("organization");
  const elsewhere = genId("organization");
  const run = genId("user").slice(-8).toLowerCase();
  const fileUrls = createFileUrls((key) => `https://cdn.test/${key}`);
  const none = { org: false, content: [] };
  const people = {
    sarah: { user: genId("user"), id: genId("orgUser") },
    james: { user: genId("user"), id: genId("orgUser") },
    emma: { user: genId("user"), id: genId("orgUser") },
    oliver: { user: genId("user"), id: genId("orgUser") },
  };
  const zoe = { user: genId("user"), id: genId("orgUser") };
  const photo = genId("asset");
  const communities = { cohort: genId("community"), alumni: genId("community") };
  const spaces = { lobby: genId("space"), secret: genId("space") };
  const items = {
    basics: genId("course"),
    draft: genId("course"),
    workbook: genId("download"),
    meetup: genId("contentEvent"),
    briefing: genId("contentEvent"),
    starter: genId("bundle"),
    locked: genId("bundle"),
    module: genId("module"),
    lesson: genId("activity"),
    hidden: genId("activity"),
  };
  const posts = { welcome: genId("post"), secret: genId("post"), pending: genId("post") };
  const comments = {
    reply: genId("comment"),
    pending: genId("comment"),
    lesson: genId("comment"),
  };
  const chats = { direct: genId("chat"), group: genId("chat"), others: genId("chat") };
  const messages = { hello: genId("message"), deleted: genId("message") };

  const member = (
    viewerId: string,
    over: Partial<NotificationsScope> = {},
  ): NotificationsScope => ({
    orgId: org,
    viewerId,
    communities: { reads: none, moderates: none },
    courses: { reads: none, moderates: none },
    ...over,
  });
  const everywhere = { org: true, content: [] };
  const asSarah = member(people.sarah.id);
  const asEmma = member(people.emma.id, {
    communities: { reads: none, moderates: { org: false, content: [communities.cohort] } },
  });
  const asOliver = member(people.oliver.id, {
    communities: { reads: everywhere, moderates: none },
    courses: { reads: everywhere, moderates: none },
  });
  const asZoe: NotificationsScope = { ...member(zoe.id), orgId: elsewhere };
  const page = (over: Partial<NotificationsQuery> = {}): NotificationsQuery => ({
    page: 1,
    pageSize: 50,
    ...over,
  });

  type Ref = { type: string; id: string } | null;
  const notified: Record<string, string> = {};

  async function notify(
    key: string,
    who: { user: string },
    fields: {
      at: string;
      subject?: Ref;
      parent?: Ref;
      community?: string;
      space?: string;
      actor?: string;
      category?: string;
      type?: string;
      reasons?: string[];
      read?: boolean;
      inApp?: boolean;
      orgId?: string;
    },
  ) {
    const id = genId("notification");
    notified[key] = id;
    await pool.query(
      `insert into notifications
         (org_id, id, user_id, type, scope, reasons, matched_reason, category, community_id,
          space_id, actor_id, subject_type, subject_id, parent_type, parent_id, display, in_app,
          created_at, read_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
      [
        fields.orgId ?? org,
        id,
        who.user,
        fields.type ?? "comment.created",
        fields.community ? (fields.space ? "space" : "community") : "org",
        fields.reasons ?? ["post_author"],
        (fields.reasons ?? ["post_author"])[0],
        fields.category ?? "comments_on_my_posts",
        fields.community ?? null,
        fields.space ?? null,
        fields.actor ?? null,
        fields.subject?.type ?? null,
        fields.subject?.id ?? null,
        fields.parent?.type ?? null,
        fields.parent?.id ?? null,
        JSON.stringify({ postTitle: "Welcome" }),
        fields.inApp ?? true,
        fields.at,
        fields.read ? fields.at : null,
      ],
    );
  }

  async function person(
    orgId: string,
    who: { user: string; id: string },
    names: [string, string],
    profile?: { displayName?: string; photo?: string },
  ) {
    await pool.query(
      "insert into users (id, external_id, email, first_name, last_name) values ($1, $2, $3, $4, $5)",
      [who.user, `ba_${who.user}`, `${names[0].toLowerCase()}.${run}@example.com`, ...names],
    );
    await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
      orgId,
      who.id,
      who.user,
    ]);
    if (profile) {
      await pool.query(
        "insert into user_profiles (user_id, display_name, image_asset_org_id, image_asset_id) values ($1, $2, $3, $4)",
        [
          who.user,
          profile.displayName ?? null,
          profile.photo ? orgId : null,
          profile.photo ?? null,
        ],
      );
    }
  }

  async function contentItem(id: string, type: string) {
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, $3)", [
      org,
      id,
      type,
    ]);
  }

  async function grant(orgUserId: string, target: { contentId?: string; bundleId?: string }) {
    await pool.query(
      `insert into entitlements (org_id, id, org_user_id, content_id, bundle_id, status, source)
       values ($1, $2, $3, $4, $5, 'active', 'manual')`,
      [org, genId("entitlement"), orgUserId, target.contentId ?? null, target.bundleId ?? null],
    );
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    queries = new DrizzleAutomationsQueries(drizzle(pool), { roles: orgRoleSet(), fileUrls });
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    for (const id of [org, elsewhere]) {
      await pool.query(
        "insert into organizations (id, name, slug, created_by) values ($1, 'Spanish in 90 Days', $1, $2)",
        [id, owner],
      );
    }
    await person(org, people.sarah, ["Sarah", "Lee"]);
    await person(org, people.james, ["James", "Park"]);
    await person(org, people.emma, ["Emma", "Stone"], { displayName: "Emma S" });
    await person(org, people.oliver, ["Oliver", "Grant"]);
    await person(elsewhere, zoe, ["Zoe", "Hart"]);
    await pool.query(
      `insert into assets (org_id, id, key, kind, filename, content_type, status, uploaded_by)
       values ($1, $2, $3, 'image', 'james.png', 'image/png', 'ready', $4)`,
      [org, photo, `files/${photo}`, people.james.id],
    );
    await pool.query(
      "insert into user_profiles (user_id, image_asset_org_id, image_asset_id) values ($1, $2, $3)",
      [people.james.user, org, photo],
    );

    for (const [id, title] of [
      [communities.cohort, "Spring cohort"],
      [communities.alumni, "Alumni circle"],
    ] as const) {
      await contentItem(id, "community");
      await pool.query(
        "insert into communities (org_id, id, title, slug, status) values ($1, $2, $3, $2, 'published')",
        [org, id, title],
      );
    }
    await pool.query(
      `insert into role_assignments (org_id, id, org_user_id, role_key, content_id, content_type, assigned_by)
       values ($1, $2, $3, 'moderator', $4, 'community', $5)`,
      [org, genId("roleAssignment"), people.james.id, communities.cohort, people.oliver.id],
    );
    for (const [id, name, rule, seq] of [
      [spaces.lobby, "Lobby", "all_members", 0],
      [spaces.secret, "Staff room", "by_invite", 1],
    ] as const) {
      await pool.query(
        "insert into spaces (org_id, id, community_id, name, seq, access_rule) values ($1, $2, $3, $4, $5, $6)",
        [org, id, communities.cohort, name, seq, rule],
      );
    }

    for (const [id, title, status] of [
      [items.basics, "Spanish basics", "published"],
      [items.draft, "Spanish advanced", "draft"],
    ] as const) {
      await contentItem(id, "course");
      await pool.query(
        "insert into courses (org_id, id, title, slug, status) values ($1, $2, $3, $2, $4)",
        [org, id, title, status],
      );
    }
    await pool.query(
      "insert into modules (org_id, id, course_id, title, seq) values ($1, $2, $3, 'Week one', 0)",
      [org, items.module, items.basics],
    );
    await pool.query(
      "insert into activities (org_id, id, module_id, course_id, seq, settings) values ($1, $2, $3, $4, 0, $5), ($1, $6, $3, $4, 1, $7)",
      [
        org,
        items.lesson,
        items.module,
        items.basics,
        JSON.stringify({ title: "Rolling your Rs" }),
        items.hidden,
        JSON.stringify({ title: "Coming soon", published: false }),
      ],
    );
    await contentItem(items.workbook, "download");
    await pool.query(
      "insert into downloads (org_id, id, title, slug, status) values ($1, $2, 'Verb workbook', $2, 'published')",
      [org, items.workbook],
    );
    for (const [id, title] of [
      [items.meetup, "Open meetup"],
      [items.briefing, "Staff briefing"],
    ] as const) {
      await contentItem(id, "event");
      await pool.query(
        `insert into events (org_id, id, title, status, starts_at, ends_at, time_zone)
         values ($1, $2, $3, 'published', '2026-12-10T10:00:00Z', '2026-12-10T11:00:00Z', 'UTC')`,
        [org, id, title],
      );
    }
    await pool.query(
      "insert into settings (org_id, namespace, scope_id, value) values ($1, 'content', $2, $3)",
      [org, items.briefing, JSON.stringify({ type: "private" })],
    );
    await pool.query(
      "insert into bundles (org_id, id, name) values ($1, $2, 'Starter pack'), ($1, $3, 'Teacher pack')",
      [org, items.starter, items.locked],
    );
    await pool.query(
      "insert into bundle_items (org_id, bundle_id, content_id) values ($1, $2, $3), ($1, $4, $5)",
      [org, items.starter, items.basics, items.locked, items.workbook],
    );

    await grant(people.sarah.id, { bundleId: items.starter });
    await grant(people.sarah.id, { contentId: items.draft });
    await grant(people.sarah.id, { contentId: communities.cohort });
    await grant(people.emma.id, { contentId: communities.cohort });
    await grant(people.james.id, { contentId: communities.cohort });

    await pool.query(
      `insert into posts (org_id, id, community_id, space_id, org_user_id, title, body, status)
       values ($1, $2, $3, $4, $5, 'Welcome everyone', 'Hi', 'published'),
              ($1, $6, $3, $7, $5, 'Staff notes', 'Hi', 'published'),
              ($1, $8, $3, $4, $5, 'Waiting for review', 'Hi', 'pending')`,
      [
        org,
        posts.welcome,
        communities.cohort,
        spaces.lobby,
        people.james.id,
        posts.secret,
        spaces.secret,
        posts.pending,
      ],
    );
    await pool.query(
      `insert into comments (org_id, id, post_id, community_id, org_user_id, body, status)
       values ($1, $2, $3, $4, $5, $6, 'published'), ($1, $7, $3, $4, $5, 'Held back', 'pending')`,
      [
        org,
        comments.reply,
        posts.welcome,
        communities.cohort,
        people.james.id,
        `Thanks <@${people.emma.id}>,\n\nsee <@${genId("orgUser")}>`,
        comments.pending,
      ],
    );
    await pool.query(
      `insert into comments (org_id, id, activity_id, org_user_id, body, status)
       values ($1, $2, $3, $4, 'Great lesson', 'published')`,
      [org, comments.lesson, items.lesson, people.james.id],
    );
    await pool.query(
      `insert into chats (org_id, id, community_id, kind) values
         ($1, $2, $3, 'direct'), ($1, $4, $3, 'group'), ($1, $5, $3, 'direct')`,
      [org, chats.direct, communities.cohort, chats.group, chats.others],
    );
    for (const [chatId, orgUserId] of [
      [chats.direct, people.sarah.id],
      [chats.direct, people.james.id],
      [chats.group, people.sarah.id],
      [chats.others, people.james.id],
      [chats.others, people.emma.id],
    ]) {
      await pool.query(
        "insert into chat_users (org_id, community_id, chat_id, org_user_id) values ($1, $2, $3, $4)",
        [org, communities.cohort, chatId, orgUserId],
      );
    }
    await pool.query(
      `insert into messages (org_id, id, community_id, chat_id, org_user_id, body)
       values ($1, $2, $3, $4, $5, $6), ($1, $7, $3, $4, $5, 'Gone')`,
      [
        org,
        messages.hello,
        communities.cohort,
        chats.direct,
        people.james.id,
        `See you ${"later ".repeat(40)}`,
        messages.deleted,
      ],
    );
    await pool.query("update messages set deleted_at = now() where org_id = $1 and id = $2", [
      org,
      messages.deleted,
    ]);

    const inCohort = { community: communities.cohort, actor: people.james.id };
    const inLobby = { ...inCohort, space: spaces.lobby };
    const sarah = people.sarah;
    await notify("reply", sarah, {
      ...inLobby,
      at: "2026-11-01T09:00:00Z",
      subject: { type: "comment", id: comments.reply },
      parent: { type: "post", id: posts.welcome },
    });
    await notify("secretPost", sarah, {
      ...inCohort,
      space: spaces.secret,
      at: "2026-11-01T10:00:00Z",
      subject: { type: "post", id: posts.secret },
      read: true,
    });
    await notify("pendingPost", sarah, {
      ...inLobby,
      at: "2026-11-01T11:00:00Z",
      subject: { type: "post", id: posts.pending },
      category: "review",
      reasons: ["moderator"],
    });
    await notify("pendingComment", sarah, {
      ...inLobby,
      at: "2026-11-01T12:00:00Z",
      subject: { type: "comment", id: comments.pending },
      parent: { type: "post", id: posts.welcome },
    });
    await notify("message", sarah, {
      ...inCohort,
      at: "2026-11-02T09:00:00Z",
      type: "message.sent",
      category: "messages",
      reasons: ["participant"],
      subject: { type: "message", id: messages.hello },
      parent: { type: "chat", id: chats.direct },
    });
    await notify("deletedMessage", sarah, {
      ...inCohort,
      at: "2026-11-02T10:00:00Z",
      type: "message.sent",
      category: "messages",
      reasons: ["participant"],
      subject: { type: "message", id: messages.deleted },
      parent: { type: "chat", id: chats.group },
    });
    await notify("othersChat", sarah, {
      ...inCohort,
      at: "2026-11-02T11:00:00Z",
      type: "chat.started",
      category: "messages",
      reasons: ["participant"],
      subject: { type: "chat", id: chats.others },
    });
    await notify("course", sarah, {
      at: "2026-11-03T09:00:00Z",
      type: "access.granted",
      category: "access",
      reasons: ["subject"],
      subject: { type: "course", id: items.basics },
    });
    await notify("draftCourse", sarah, {
      at: "2026-11-03T10:00:00Z",
      type: "access.granted",
      category: "access",
      reasons: ["subject"],
      subject: { type: "course", id: items.draft },
    });
    await notify("lesson", sarah, {
      at: "2026-11-03T11:00:00Z",
      type: "content.published",
      category: "course_content",
      reasons: ["course_member"],
      subject: { type: "activity", id: items.lesson },
      parent: { type: "course", id: items.basics },
    });
    await notify("hiddenLesson", sarah, {
      at: "2026-11-03T12:00:00Z",
      type: "content.published",
      category: "course_content",
      reasons: ["course_member"],
      subject: { type: "activity", id: items.hidden },
    });
    await notify("lessonComment", sarah, {
      at: "2026-11-03T13:00:00Z",
      actor: people.james.id,
      reasons: ["thread_participant"],
      subject: { type: "comment", id: comments.lesson },
      parent: { type: "activity", id: items.lesson },
    });
    await notify("download", sarah, {
      at: "2026-11-04T09:00:00Z",
      type: "access.granted",
      category: "access",
      reasons: ["subject"],
      subject: { type: "download", id: items.workbook },
    });
    await notify("meetup", sarah, {
      at: "2026-11-04T10:00:00Z",
      type: "event.changed",
      category: "events",
      reasons: ["event_member"],
      subject: { type: "event", id: items.meetup },
      read: true,
    });
    await notify("briefing", sarah, {
      at: "2026-11-04T11:00:00Z",
      type: "event.changed",
      category: "events",
      reasons: ["event_member"],
      subject: { type: "event", id: items.briefing },
    });
    await notify("starter", sarah, {
      at: "2026-11-04T12:00:00Z",
      type: "access.granted",
      category: "access",
      reasons: ["subject"],
      subject: { type: "bundle", id: items.starter },
    });
    await notify("lockedBundle", sarah, {
      at: "2026-11-04T13:00:00Z",
      type: "access.granted",
      category: "access",
      reasons: ["subject"],
      subject: { type: "bundle", id: items.locked },
    });
    await notify("alumni", sarah, {
      community: communities.alumni,
      at: "2026-11-05T09:00:00Z",
      subject: { type: "community", id: communities.alumni },
    });
    await notify("email", sarah, { at: "2026-11-05T10:00:00Z", inApp: false });
    await notify("emmas", people.emma, {
      ...inLobby,
      at: "2026-11-01T11:00:00Z",
      subject: { type: "post", id: posts.pending },
      category: "review",
      reasons: ["moderator"],
    });
    await notify("zoes", zoe, { at: "2026-11-01T09:00:00Z", orgId: elsewhere });
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  async function sarahs(): Promise<Record<string, NotificationListItem>> {
    const found = await queries.listMemberNotifications(page(), asSarah);
    return Object.fromEntries(
      Object.entries(notified).flatMap(([key, id]) => {
        const row = found.rows.find((candidate) => candidate.id === id);
        return row ? [[key, row]] : [];
      }),
    );
  }

  it("lists the caller's in-app notifications newest first, leaving out communities they cannot open", async () => {
    const found = await queries.listMemberNotifications(page(), asSarah);

    expect(found.total).toBe(17);
    expect(found.unreadCount).toBe(15);
    expect(found.rows).toHaveLength(17);
    expect(found.rows[0]!.id).toBe(notified.lockedBundle);
    expect(found.rows.at(-1)!.id).toBe(notified.reply);
    const ids = found.rows.map((row) => row.id);
    expect(ids).not.toContain(notified.alumni);
    expect(ids).not.toContain(notified.email);
    expect(ids).not.toContain(notified.emmas);
    for (const row of found.rows) {
      expect(notificationListItemSchema.parse(row)).toEqual(row);
    }
  });

  it("joins in the community, the space and the person who acted with their badge there", async () => {
    const { reply, course, lessonComment } = await sarahs();

    expect(reply!.community).toEqual({ id: communities.cohort, title: "Spring cohort" });
    expect(reply!.space).toEqual({ id: spaces.lobby, name: "Lobby" });
    expect(reply!.actor).toEqual({
      orgUserId: people.james.id,
      name: "James Park",
      imageUrl: fileUrls.publicImage(org, people.james.id, photo),
      team: true,
      roleName: "Moderator",
    });
    expect(course!.community).toBeNull();
    expect(course!.actor).toBeNull();
    expect(lessonComment!.actor).toMatchObject({ team: false, roleName: null });
  });

  it("titles each item that exists, also one the caller can no longer open, and gives null for the rest", async () => {
    const rows = await sarahs();
    const subject = (key: string) => rows[key]!.subject;

    expect(subject("reply")).toEqual({
      type: "comment",
      id: comments.reply,
      title: "Welcome everyone",
      excerpt: "Thanks @Emma S, see @A member",
    });
    expect(rows.reply!.parent).toEqual({
      type: "post",
      id: posts.welcome,
      title: "Welcome everyone",
      excerpt: null,
    });
    expect(subject("secretPost")).toMatchObject({ type: "post", title: "Staff notes" });
    expect(rows.secretPost!.space).toEqual({ id: spaces.secret, name: "Staff room" });
    expect(subject("pendingPost")).toBeNull();
    expect(subject("pendingComment")).toBeNull();
    expect(subject("message")).toEqual({
      type: "message",
      id: messages.hello,
      title: "James Park",
      excerpt: `See you ${"later ".repeat(40)}`.trim().slice(0, 140),
    });
    expect(rows.message!.parent).toMatchObject({ type: "chat", title: "James Park" });
    expect(subject("deletedMessage")).toBeNull();
    expect(rows.deletedMessage!.parent).toMatchObject({ type: "chat", title: "Group chat" });
    expect(subject("othersChat")?.title.split(", ").sort()).toEqual(["Emma S", "James Park"]);
    expect(subject("course")).toMatchObject({ title: "Spanish basics", excerpt: null });
    expect(subject("draftCourse")).toMatchObject({ title: "Spanish advanced" });
    expect(subject("lesson")).toMatchObject({ title: "Rolling your Rs" });
    expect(subject("hiddenLesson")).toMatchObject({ title: "Coming soon" });
    expect(subject("lessonComment")).toEqual({
      type: "comment",
      id: comments.lesson,
      title: "Rolling your Rs",
      excerpt: "Great lesson",
    });
    expect(subject("download")).toMatchObject({ title: "Verb workbook" });
    expect(subject("meetup")).toMatchObject({ title: "Open meetup" });
    expect(subject("briefing")).toMatchObject({ title: "Staff briefing" });
    expect(subject("starter")).toMatchObject({ title: "Starter pack" });
    expect(subject("lockedBundle")).toMatchObject({ title: "Teacher pack" });
  });

  it("titles a comment on a lesson also while the course is a draft or the lesson unpublished", async () => {
    const lessonComment = async () => (await sarahs()).lessonComment!.subject;
    const during = async (change: string, restore: string) => {
      await pool.query(change, [org, items.basics, items.lesson]);
      try {
        return await lessonComment();
      } finally {
        await pool.query(restore, [org, items.basics, items.lesson]);
      }
    };

    expect(
      await during(
        "update courses set status = 'draft' where org_id = $1 and id = $2 and $3::text is not null",
        "update courses set status = 'published' where org_id = $1 and id = $2 and $3::text is not null",
      ),
    ).toMatchObject({ title: "Rolling your Rs" });
    expect(
      await during(
        `update activities set settings = settings || '{"published": false}'
         where org_id = $1 and course_id = $2 and id = $3`,
        `update activities set settings = settings - 'published'
         where org_id = $1 and course_id = $2 and id = $3`,
      ),
    ).toMatchObject({ title: "Rolling your Rs" });
    expect(await lessonComment()).toMatchObject({ title: "Rolling your Rs" });
  });

  it("titles a bundle and a download whatever grants the caller holds", async () => {
    const grantId = genId("entitlement");
    await pool.query(
      `insert into entitlements (org_id, id, org_user_id, content_id, status, source)
       values ($1, $2, $3, $4, 'active', 'manual')`,
      [org, grantId, people.sarah.id, items.workbook],
    );
    try {
      const rows = await sarahs();
      expect(rows.download!.subject).toMatchObject({ title: "Verb workbook" });
      expect(rows.lockedBundle!.subject).toMatchObject({ title: "Teacher pack" });
      expect(rows.starter!.subject).toMatchObject({ title: "Starter pack" });
    } finally {
      await pool.query("delete from entitlements where org_id = $1 and id = $2", [org, grantId]);
    }
  });

  it("titles what the caller reads or moderates without a grant", async () => {
    const asReader = await queries.listMemberNotifications(page(), {
      ...asOliver,
      viewerId: people.sarah.id,
    });
    const byId = new Map(asReader.rows.map((row) => [row.id, row]));
    expect(byId.get(notified.draftCourse!)!.subject).toMatchObject({ title: "Spanish advanced" });
    expect(byId.get(notified.download!)!.subject).toMatchObject({ title: "Verb workbook" });
    expect(byId.get(notified.briefing!)!.subject).toMatchObject({ title: "Staff briefing" });
    expect(byId.get(notified.lockedBundle!)!.subject).toMatchObject({ title: "Teacher pack" });
    expect(byId.get(notified.secretPost!)!.subject).toMatchObject({ title: "Staff notes" });
    expect(byId.get(notified.hiddenLesson!)!.subject).toMatchObject({ title: "Coming soon" });
    expect(byId.get(notified.alumni!)!.subject).toMatchObject({ title: "Alumni circle" });

    const moderated = await queries.getMemberNotification(notified.emmas!, asEmma);
    expect(moderated.subject).toMatchObject({ type: "post", title: "Waiting for review" });
  });

  it("filters by scope, community, category, reason, type and unread", async () => {
    const ids = async (query: Partial<NotificationsQuery>) =>
      (await queries.listMemberNotifications(page(query), asSarah)).rows.map((row) => row.id);

    expect(await ids({ scope: "org" })).toHaveLength(10);
    expect(await ids({ scope: "community" })).toHaveLength(7);
    expect(await ids({ communityId: communities.cohort })).toHaveLength(7);
    expect(await ids({ communityId: communities.cohort, includeOrg: true })).toHaveLength(17);
    expect(await ids({ communityId: communities.alumni })).toEqual([]);
    expect(await ids({ category: ["events", "review"] })).toEqual([
      notified.briefing,
      notified.meetup,
      notified.pendingPost,
    ]);
    expect(await ids({ reason: ["thread_participant", "moderator"] })).toEqual([
      notified.lessonComment,
      notified.pendingPost,
    ]);
    expect(await ids({ type: ["chat.started"] })).toEqual([notified.othersChat]);
    const unread = await queries.listMemberNotifications(page({ unread: true, scope: "org" }), asSarah);
    expect(unread.total).toBe(9);
    expect(unread.unreadCount).toBe(9);
    expect(unread.rows.map((row) => row.id)).not.toContain(notified.meetup);
  });

  it("pages in the database and keeps the totals of the whole list", async () => {
    const first = await queries.listMemberNotifications(page({ page: 1, pageSize: 5 }), asSarah);
    const second = await queries.listMemberNotifications(page({ page: 2, pageSize: 5 }), asSarah);
    const past = await queries.listMemberNotifications(page({ page: 9, pageSize: 5 }), asSarah);

    expect(first).toMatchObject({ total: 17, unreadCount: 15, page: 1, pageSize: 5 });
    expect(second.rows.map((row) => row.id)).toEqual([
      notified.lessonComment,
      notified.hiddenLesson,
      notified.lesson,
      notified.draftCourse,
      notified.course,
    ]);
    expect(first.rows.map((row) => row.id)).not.toContain(second.rows[0]!.id);
    expect(past).toMatchObject({ rows: [], total: 17, unreadCount: 15 });
  });

  it("reads one notification in the list shape, and refuses anything else as not found", async () => {
    const found = await queries.getMemberNotification(notified.reply!, asSarah);
    expect(notificationDetailSchema.parse(found)).toEqual(found);
    expect(found.subject).toMatchObject({ type: "comment", title: "Welcome everyone" });

    for (const [id, scope] of [
      [notified.emmas!, asSarah],
      [notified.email!, asSarah],
      [notified.alumni!, asSarah],
      [notified.reply!, asEmma],
      [notified.reply!, { ...asSarah, orgId: elsewhere }],
    ] as const) {
      await expect(queries.getMemberNotification(id, scope)).rejects.toBeInstanceOf(NotFoundError);
    }
  });

  it("counts unread notifications outside any community and in each community the caller can open", async () => {
    const counts = await queries.getMemberNotificationUnreadCounts(asSarah);
    expect(notificationUnreadCountsSchema.parse(counts)).toEqual(counts);
    expect(counts).toEqual({
      org: 9,
      communities: [{ communityId: communities.cohort, unread: 6 }],
    });

    const reader = await queries.getMemberNotificationUnreadCounts({ ...asOliver, viewerId: people.sarah.id });
    expect(reader.communities).toHaveLength(2);
    expect(reader.communities).toEqual(
      expect.arrayContaining([
        { communityId: communities.cohort, unread: 6 },
        { communityId: communities.alumni, unread: 1 },
      ]),
    );
    await expect(queries.getMemberNotificationUnreadCounts(member(people.oliver.id))).resolves.toEqual({
      org: 0,
      communities: [],
    });
  });

  it("keeps each organization's notifications apart", async () => {
    const zoes = await queries.listMemberNotifications(page(), asZoe);
    expect(zoes.rows.map((row) => row.id)).toEqual([notified.zoes]);
    await expect(
      queries.listMemberNotifications(page(), { ...asSarah, orgId: elsewhere }),
    ).resolves.toMatchObject({ rows: [], total: 0 });
  });
});
