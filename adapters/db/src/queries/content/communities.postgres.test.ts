import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { createFileUrls, fakeAssetLinks } from "@headless-lms/core/assets";
import type { SpacesScope } from "@headless-lms/core/content";
import type { ContentReach } from "@headless-lms/core/shared/queries";
import { orgRoleSet } from "@headless-lms/core/organizations";
import {
  communityDetailSchema,
  communityListItemSchema,
  dmSettingsDefaults,
  spaceDetailSchema,
  spaceListItemSchema,
  notificationCategoryListInUseSchema,
} from "@headless-lms/core/schemas";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import { genId } from "@headless-lms/core/shared/id";
import { noopLogger } from "@headless-lms/core/shared/logger";
import type { CommunitiesQuery, CommunityListItem } from "@headless-lms/core/types";
import { runMigrations } from "../../migrate.js";
import { DrizzleContentQueries } from "../content.js";
import { categoryLists, DEFAULT_CATEGORIES } from "../testing.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("community and space queries on Postgres", () => {
  let pool: pg.Pool;
  let queries: DrizzleContentQueries;
  const org = genId("organization");
  const elsewhere = genId("organization");
  const run = genId("user").slice(-8).toLowerCase();
  const people = {
    sarah: genId("orgUser"),
    james: genId("orgUser"),
    emma: genId("orgUser"),
    oliver: genId("orgUser"),
    liam: genId("orgUser"),
    noah: genId("orgUser"),
  };
  const communities = {
    cohort: genId("community"),
    autumn: genId("community"),
    alumni: genId("community"),
  };
  const foreign = genId("community");
  const spaces = {
    lobby: genId("space"),
    inner: genId("space"),
    secret: genId("space"),
    autumn: genId("space"),
  };
  const items = {
    basics: genId("course"),
    advanced: genId("course"),
    workbook: genId("download"),
  };
  const images = { cover: genId("asset"), icon: genId("asset"), draft: genId("asset") };
  const topics = { wins: genId("topic"), intros: genId("topic"), plans: genId("topic") };
  const links = {
    basics: genId("spaceLink"),
    advanced: genId("spaceLink"),
    workbook: genId("spaceLink"),
  };
  const digest = { cadence: "weekly", weekday: 4, hour: 7, timeZone: "Europe/Madrid" };
  const fileUrls = createFileUrls((key) => `https://cdn.test/${key}`);
  const signed = (key: string) => `https://signed.test/${key}`;
  const none = { org: false, content: [] };
  const everywhere = { org: true, content: [] };

  const reader: SpacesScope = {
    orgId: org,
    viewerId: people.sarah,
    communities: { reads: everywhere, moderates: everywhere },
    linked: { course: everywhere, download: everywhere, community: everywhere, event: everywhere },
  };
  const member = (
    viewerId: string,
    held: Partial<ContentReach> = {},
    linked: Partial<SpacesScope["linked"]> = {},
  ): SpacesScope => ({
    orgId: org,
    viewerId,
    communities: { reads: none, moderates: none, ...held },
    linked: { course: none, download: none, community: none, event: none, ...linked },
  });
  const moderator = (viewerId: string) =>
    member(viewerId, { moderates: { org: false, content: [communities.cohort] } });

  async function person(orgId: string, orgUserId: string, names: [string, string]) {
    const userId = genId("user");
    await pool.query(
      "insert into users (id, external_id, email, first_name, last_name) values ($1, $2, $3, $4, $5)",
      [userId, `ba_${userId}`, `${names[0].toLowerCase()}.${run}@example.com`, ...names],
    );
    await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
      orgId,
      orgUserId,
      userId,
    ]);
  }

  async function image(id: string) {
    await pool.query(
      `insert into assets (org_id, id, key, kind, filename, content_type, status, uploaded_by)
       values ($1, $2, $3, 'image', 'image.png', 'image/png', 'ready', $4)`,
      [org, id, `files/${id}`, people.sarah],
    );
  }

  async function community(
    orgId: string,
    id: string,
    title: string,
    status: "draft" | "published",
    createdAt: string,
    extra: { thumbnail?: string; settings?: Record<string, unknown>; description?: string } = {},
  ) {
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'community')", [
      orgId,
      id,
    ]);
    await pool.query(
      `insert into communities
         (org_id, id, title, slug, description, status, thumbnail_asset_id, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $8)`,
      [
        orgId,
        id,
        title,
        title.toLowerCase().replace(/\s+/g, "-"),
        extra.description ?? "",
        status,
        extra.thumbnail ?? null,
        createdAt,
      ],
    );
    if (extra.settings) {
      await pool.query(
        "insert into settings (org_id, namespace, scope_id, value) values ($1, 'content', $2, $3)",
        [orgId, id, JSON.stringify(extra.settings)],
      );
    }
  }

  async function space(
    id: string,
    communityId: string,
    name: string,
    seq: number,
    accessRule: "all_members" | "by_request" | "by_invite",
    extra: { capacity?: number; cover?: string; icon?: string } = {},
  ) {
    await pool.query(
      `insert into spaces
         (org_id, id, community_id, name, description, seq, access_rule, capacity, settings,
          cover_asset_id, icon_asset_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        org,
        id,
        communityId,
        name,
        `About ${name}`,
        seq,
        accessRule,
        extra.capacity ?? null,
        JSON.stringify({ comments: true, reactions: false, requireReview: true }),
        extra.cover ?? null,
        extra.icon ?? null,
      ],
    );
  }

  async function item(
    table: "courses" | "downloads",
    type: string,
    id: string,
    title: string,
    status: string,
  ) {
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, $3)", [
      org,
      id,
      type,
    ]);
    await pool.query(
      `insert into ${table} (org_id, id, title, slug, status) values ($1, $2, $3, $2, $4)`,
      [org, id, title, status],
    );
  }

  async function grant(orgUserId: string, target: { contentId?: string; bundleId?: string }) {
    await pool.query(
      `insert into entitlements (org_id, id, org_user_id, content_id, bundle_id, status, source)
       values ($1, $2, $3, $4, $5, 'active', 'manual')`,
      [org, genId("entitlement"), orgUserId, target.contentId ?? null, target.bundleId ?? null],
    );
  }

  async function place(
    orgUserId: string,
    spaceId: string,
    status: "requested" | "invited" | "active" | "revoked",
  ) {
    await pool.query(
      `insert into space_members (org_id, id, community_id, space_id, org_user_id, status, source)
       values ($1, $2, $3, $4, $5, $6, 'manual')`,
      [org, genId("spaceMember"), communities.cohort, spaceId, orgUserId, status],
    );
  }

  async function list(scope: SpacesScope, query: Partial<CommunitiesQuery> = {}) {
    return queries.listCommunities({ page: 1, pageSize: 20, ...query }, scope);
  }

  const titles = (rows: CommunityListItem[]) => rows.map((row) => row.title);

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    queries = new DrizzleContentQueries(drizzle(pool), {
      roles: orgRoleSet(),
      fileUrls,
      links: fakeAssetLinks({ sign: async (key) => signed(key) }),
      categoryLists,
      logger: noopLogger,
    });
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
    await person(org, people.emma, ["Emma", "Stone"]);
    await person(org, people.oliver, ["Oliver", "Reed"]);
    await person(org, people.liam, ["Liam", "Cole"]);
    await person(org, people.noah, ["Noah", "Hill"]);

    await image(images.cover);
    await image(images.icon);
    await image(images.draft);

    await community(org, communities.cohort, "Spring cohort", "published", "2026-01-01T09:00:00Z", {
      thumbnail: images.cover,
      description: "Practice together",
      settings: { dm: { memberToMember: false, groupSize: 12 }, digest },
    });
    await community(org, communities.autumn, "Autumn cohort", "draft", "2026-02-01T09:00:00Z", {
      thumbnail: images.draft,
    });
    await community(org, communities.alumni, "alumni", "published", "2026-03-01T09:00:00Z");
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'community')", [
      elsewhere,
      foreign,
    ]);
    await pool.query(
      "insert into communities (org_id, id, title, slug, status) values ($1, $2, 'Glass school', 'glass', 'published')",
      [elsewhere, foreign],
    );

    await space(spaces.lobby, communities.cohort, "Lobby", 0, "all_members", {
      cover: images.cover,
      icon: images.icon,
    });
    await space(spaces.inner, communities.cohort, "Inner circle", 1, "by_request", {
      capacity: 1,
    });
    await space(spaces.secret, communities.cohort, "Secret", 2, "by_invite");
    await space(spaces.autumn, communities.autumn, "Welcome", 0, "all_members", {
      cover: images.draft,
    });

    await item("courses", "course", items.basics, "Spanish Basics", "published");
    await item("courses", "course", items.advanced, "Spanish Advanced", "draft");
    await item("downloads", "download", items.workbook, "Workbook", "published");
    for (const [id, spaceId, name, seq] of [
      [topics.wins, spaces.lobby, "Wins", 1],
      [topics.intros, spaces.lobby, "Intros", 0],
      [topics.plans, spaces.inner, "Plans", 0],
    ] as const) {
      await pool.query(
        "insert into space_topics (org_id, id, space_id, name, seq) values ($1, $2, $3, $4, $5)",
        [org, id, spaceId, name, seq],
      );
    }
    for (const [id, contentId, seq] of [
      [links.workbook, items.workbook, 2],
      [links.basics, items.basics, 0],
      [links.advanced, items.advanced, 1],
    ] as const) {
      await pool.query(
        "insert into space_links (org_id, id, space_id, content_id, seq) values ($1, $2, $3, $4, $5)",
        [org, id, spaces.lobby, contentId, seq],
      );
    }

    const bundle = genId("bundle");
    await pool.query("insert into bundles (org_id, id, name) values ($1, $2, 'Starter pack')", [
      org,
      bundle,
    ]);
    await pool.query(
      "insert into bundle_items (org_id, bundle_id, content_id) values ($1, $2, $3)",
      [org, bundle, communities.cohort],
    );
    await grant(people.james, { contentId: communities.cohort });
    await grant(people.james, { contentId: communities.autumn });
    await grant(people.emma, { contentId: communities.cohort });
    await grant(people.liam, { bundleId: bundle });

    for (const moderatorId of [people.emma, people.oliver]) {
      await pool.query(
        `insert into role_assignments (org_id, id, org_user_id, role_key, content_id, content_type, assigned_by)
         values ($1, $2, $3, 'moderator', $4, 'community', 'system')`,
        [org, genId("roleAssignment"), moderatorId, communities.cohort],
      );
    }

    await place(people.james, spaces.inner, "active");
    await place(people.emma, spaces.inner, "active");
    await place(people.noah, spaces.inner, "active");
    await place(people.liam, spaces.inner, "requested");
    await place(people.liam, spaces.secret, "invited");
    await place(people.james, spaces.secret, "revoked");

    await pool.query(
      `insert into subscriptions (org_id, org_user_id, item_type, item_id, state, muted_until)
       values ($1, $2, 'space', $3, 'muted', null), ($1, $2, 'space', $4, 'muted', '2020-01-01T00:00:00Z'),
              ($1, $5, 'space', $3, 'muted', '2099-01-01T00:00:00Z')`,
      [org, people.james, spaces.lobby, spaces.inner, people.liam],
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  describe("listCommunities", () => {
    it("lists every community of the organization to a holder of communities:read, newest first", async () => {
      const page = await list(reader);

      expect(page.total).toBe(3);
      expect(titles(page.rows)).toEqual(["alumni", "Autumn cohort", "Spring cohort"]);
      for (const row of page.rows) {
        expect(communityListItemSchema.parse(row)).toEqual(row);
      }
      expect(page.rows[2]).toEqual({
        orgId: org,
        id: communities.cohort,
        type: "community",
        title: "Spring cohort",
        slug: "spring-cohort",
        description: "Practice together",
        status: "published",
        thumbnailAssetId: images.cover,
        thumbnailUrl: fileUrls.publicImage(org, communities.cohort, images.cover),
        settings: { dm: { ...dmSettingsDefaults, memberToMember: false, groupSize: 12 }, digest },
        createdAt: new Date("2026-01-01T09:00:00Z"),
        updatedAt: new Date("2026-01-01T09:00:00Z"),
        memberCount: 3,
        spaceCount: 3,
      });
      expect(page.rows[1]).toMatchObject({
        status: "draft",
        thumbnailUrl: signed(`files/${images.draft}`),
        settings: { dm: dmSettingsDefaults, digest: null },
        memberCount: 0,
        spaceCount: 1,
      });
    });

    it("shows a member the published communities a grant opens to them, directly or through a bundle", async () => {
      for (const viewer of [people.james, people.liam]) {
        const page = await list(member(viewer));
        expect(titles(page.rows)).toEqual(["Spring cohort"]);
        expect(page.total).toBe(1);
      }
      expect((await list(member(people.noah))).rows).toEqual([]);
    });

    it("keeps the communities a caller reads by permission, or the ones they hold only by a grant", async () => {
      const editor = member(people.james, { reads: { org: false, content: [communities.autumn] } });

      expect(titles((await list(editor, { sort: "title" })).rows)).toEqual([
        "Autumn cohort",
        "Spring cohort",
      ]);
      expect(titles((await list(editor, { permitted: true })).rows)).toEqual(["Autumn cohort"]);
      expect(titles((await list(editor, { permitted: false })).rows)).toEqual(["Spring cohort"]);
    });

    it("shows a moderator only the communities they are a member of", async () => {
      const granted = await list(moderator(people.emma));
      const ungranted = await list(moderator(people.oliver));

      expect(titles(granted.rows)).toEqual(["Spring cohort"]);
      expect(ungranted).toMatchObject({ rows: [], total: 0 });
    });

    it("shows a draft only to a holder of communities:read on it", async () => {
      const onAutumn = { org: false, content: [communities.autumn] };

      expect(titles((await list(member(people.noah, { reads: onAutumn }))).rows)).toEqual([
        "Autumn cohort",
      ]);
      expect((await list(member(people.noah, { moderates: onAutumn }))).rows).toEqual([]);
    });

    it("filters by status and search, sorts and pages", async () => {
      expect(titles((await list(reader, { status: ["draft"] })).rows)).toEqual(["Autumn cohort"]);
      expect((await list(reader, { status: ["draft", "published"] })).total).toBe(
        (await list(reader)).total,
      );
      expect(titles((await list(reader, { search: "COHORT" })).rows)).toEqual([
        "Autumn cohort",
        "Spring cohort",
      ]);
      expect(titles((await list(reader, { search: "practice" })).rows)).toEqual(["Spring cohort"]);
      expect(titles((await list(reader, { sort: "title" })).rows)).toEqual([
        "alumni",
        "Autumn cohort",
        "Spring cohort",
      ]);
      expect(titles((await list(reader, { sort: "-title" })).rows)[0]).toBe("Spring cohort");
      expect(titles((await list(reader, { sort: "createdAt" })).rows)[0]).toBe("Spring cohort");
      expect(titles((await list(reader, { sort: "status" })).rows)[0]).toBe("Autumn cohort");

      const second = await list(reader, { sort: "title", page: 2, pageSize: 2 });
      expect(second).toMatchObject({ total: 3, page: 2, pageSize: 2 });
      expect(titles(second.rows)).toEqual(["Spring cohort"]);
      expect(await list(reader, { page: 4, pageSize: 2 })).toMatchObject({ total: 3, rows: [] });
    });

    it("reads one organization only", async () => {
      expect(titles((await list({ ...reader, orgId: elsewhere })).rows)).toEqual(["Glass school"]);
      expect((await list(reader)).rows.map((row) => row.id)).not.toContain(foreign);
    });
  });

  describe("getCommunity", () => {
    it("returns one community in the shape of a list row", async () => {
      const community = await queries.getCommunity(communities.cohort, member(people.james));

      expect(communityDetailSchema.parse(community)).toEqual(community);
      expect(community).toMatchObject({
        id: communities.cohort,
        memberCount: 3,
        spaceCount: 3,
      });
      await expect(
        queries.getCommunity(communities.cohort, moderator(people.oliver)),
      ).rejects.toThrow(NotFoundError);
    });

    it("is not found for a community the caller does not see, another org's and an unknown id", async () => {
      await expect(queries.getCommunity(communities.autumn, member(people.james))).rejects.toThrow(
        NotFoundError,
      );
      await expect(queries.getCommunity(communities.cohort, member(people.noah))).rejects.toThrow(
        NotFoundError,
      );
      await expect(queries.getCommunity(foreign, reader)).rejects.toThrow(NotFoundError);
      await expect(queries.getCommunity("cmy_missing", reader)).rejects.toThrow(NotFoundError);
    });
  });

  describe("listSpaces", () => {
    it("returns every space in order with topics, links, counts and images to a reader", async () => {
      const found = await queries.listSpaces(communities.cohort, reader);

      expect(found.map((row) => row.name)).toEqual(["Lobby", "Inner circle", "Secret"]);
      for (const row of found) {
        expect(spaceListItemSchema.parse(row)).toEqual(row);
        expect(row.locked).toBe(false);
      }
      expect(found[0]).toEqual({
        orgId: org,
        id: spaces.lobby,
        communityId: communities.cohort,
        name: "Lobby",
        description: "About Lobby",
        seq: 0,
        accessRule: "all_members",
        capacity: null,
        settings: { comments: true, reactions: false, requireReview: true },
        coverAssetId: images.cover,
        backgroundAssetId: null,
        iconAssetId: images.icon,
        createdAt: expect.any(Date),
        updatedAt: expect.any(Date),
        coverUrl: fileUrls.publicImage(org, spaces.lobby, images.cover),
        backgroundUrl: null,
        iconUrl: fileUrls.publicImage(org, spaces.lobby, images.icon),
        topics: [
          expect.objectContaining({
            id: topics.intros,
            name: "Intros",
            seq: 0,
            spaceId: spaces.lobby,
          }),
          expect.objectContaining({ id: topics.wins, name: "Wins", seq: 1 }),
        ],
        links: [
          expect.objectContaining({
            id: links.basics,
            contentId: items.basics,
            type: "course",
            title: "Spanish Basics",
          }),
          expect.objectContaining({
            id: links.advanced,
            contentId: items.advanced,
            type: "course",
            title: "Spanish Advanced",
          }),
          expect.objectContaining({
            id: links.workbook,
            contentId: items.workbook,
            type: "download",
            title: "Workbook",
          }),
        ],
        memberCount: 3,
        standing: null,
        locked: false,
        full: false,
        subscription: null,
      });
    });

    it("counts the granted members with an active place, leaving out people who open every space", async () => {
      const [, inner] = await queries.listSpaces(communities.cohort, reader);

      expect(inner).toMatchObject({
        name: "Inner circle",
        memberCount: 1,
        capacity: 1,
        full: true,
      });
    });

    it("gives a member every field of the spaces they see, marking the ones they cannot open locked", async () => {
      const found = await queries.listSpaces(communities.cohort, member(people.liam));

      expect(found.map((row) => [row.name, row.locked, row.standing])).toEqual([
        ["Lobby", false, null],
        ["Inner circle", true, "requested"],
        ["Secret", true, "invited"],
      ]);
      expect(found[1]).toMatchObject({
        description: "About Inner circle",
        capacity: 1,
        settings: { comments: true, reactions: false, requireReview: true },
        links: [],
        subscription: null,
        memberCount: 1,
        full: true,
        accessRule: "by_request",
      });
      expect(found[0]?.subscription).toEqual({
        state: "muted",
        mutedUntil: new Date("2099-01-01T00:00:00Z"),
      });
      expect(found[1]?.topics.map((topic) => topic.name)).toEqual(["Plans"]);
      for (const row of found) {
        expect(spaceListItemSchema.parse(row)).toEqual(row);
      }
    });

    it("leaves out a by-invite space the member holds no open place in", async () => {
      const found = await queries.listSpaces(communities.cohort, member(people.james));

      expect(found.map((row) => [row.name, row.locked, row.standing])).toEqual([
        ["Lobby", false, null],
        ["Inner circle", false, "active"],
      ]);
      expect(found[0]?.subscription).toEqual({ state: "muted", mutedUntil: null });
      expect(found[1]?.subscription).toBeNull();
    });

    it("leaves a link to an unpublished item out unless the caller reads that item", async () => {
      const [plain] = await queries.listSpaces(communities.cohort, member(people.james));
      const [reads] = await queries.listSpaces(
        communities.cohort,
        member(people.james, {}, { course: { org: false, content: [items.advanced] } }),
      );

      expect(plain?.links.map((link) => link.title)).toEqual(["Spanish Basics", "Workbook"]);
      expect(reads?.links.map((link) => link.title)).toEqual([
        "Spanish Basics",
        "Spanish Advanced",
        "Workbook",
      ]);
    });

    it("opens every space to a moderator who is a member and is not found for one who is not", async () => {
      const granted = await queries.listSpaces(communities.cohort, moderator(people.emma));

      expect(granted.map((row) => [row.name, row.locked])).toEqual([
        ["Lobby", false],
        ["Inner circle", false],
        ["Secret", false],
      ]);
      await expect(
        queries.listSpaces(communities.cohort, moderator(people.oliver)),
      ).rejects.toThrow(NotFoundError);
    });

    it("serves the images of a draft community through signed links", async () => {
      const [welcome] = await queries.listSpaces(communities.autumn, reader);

      expect(welcome).toMatchObject({
        name: "Welcome",
        coverUrl: signed(`files/${images.draft}`),
        memberCount: 0,
      });
    });

    it("returns no space for a community without one and is not found for a hidden community", async () => {
      expect(await queries.listSpaces(communities.alumni, reader)).toEqual([]);
      await expect(queries.listSpaces(communities.cohort, member(people.noah))).rejects.toThrow(
        NotFoundError,
      );
      await expect(queries.listSpaces(communities.autumn, member(people.james))).rejects.toThrow(
        NotFoundError,
      );
      await expect(
        queries.listSpaces(communities.cohort, { ...reader, orgId: elsewhere }),
      ).rejects.toThrow(NotFoundError);
    });
  });

  describe("getSpace", () => {
    it("returns one space in the shape of a list row", async () => {
      const [listed] = await queries.listSpaces(communities.cohort, member(people.liam));
      const one = await queries.getSpace(spaces.lobby, member(people.liam));

      expect(one).toEqual(listed);
      expect(spaceDetailSchema.parse(one)).toEqual(one);
    });

    it("is not found for another organization, a hidden by-invite space, a hidden community and a missing space", async () => {
      await expect(queries.getSpace(spaces.lobby, { ...reader, orgId: elsewhere })).rejects.toThrow(
        NotFoundError,
      );
      await expect(queries.getSpace(spaces.secret, member(people.james))).rejects.toThrow(
        NotFoundError,
      );
      await expect(queries.getSpace(spaces.lobby, member(people.noah))).rejects.toThrow(
        NotFoundError,
      );
      await expect(queries.getSpace("spc_missing", reader)).rejects.toThrow(NotFoundError);
      expect((await queries.getSpace(spaces.secret, member(people.liam))).standing).toBe("invited");
    });
  });

  describe("getCommunityNotificationCategories", () => {
    it("returns the default list for a community without one and the stored list once saved", async () => {
      const before = await queries.getCommunityNotificationCategories(communities.cohort, reader);
      expect(notificationCategoryListInUseSchema.parse(before)).toEqual(before);
      expect(before).toEqual({ categories: DEFAULT_CATEGORIES.community, source: "default" });

      const stored = [
        {
          key: "replies",
          covers: [{ type: "comment.created", reasons: ["post_author"] }],
          channels: {
            push: { default: true, locked: false },
            inApp: { default: true, locked: false },
          },
          perSpace: false,
        },
      ];
      await pool.query(
        `insert into settings (org_id, namespace, scope_id, value) values ($1, 'content', $2, $3)
         on conflict (org_id, namespace, scope_id) do update set value = settings.value || excluded.value`,
        [org, communities.alumni, JSON.stringify({ notificationCategories: stored })],
      );

      expect(await queries.getCommunityNotificationCategories(communities.alumni, reader)).toEqual({
        categories: [
          {
            key: "replies",
            covers: [{ type: "comment.created", reasons: ["post_author"] }],
            channels: { inApp: { default: true, locked: false } },
            perSpace: false,
          },
        ],
        source: "stored",
      });
      expect(
        (await queries.getCommunityNotificationCategories(communities.cohort, reader)).source,
      ).toBe("default");
    });

    it("does not find a community of another organization or one that does not exist", async () => {
      await expect(
        queries.getCommunityNotificationCategories(foreign, reader),
      ).rejects.toBeInstanceOf(NotFoundError);
      await expect(
        queries.getCommunityNotificationCategories(genId("community"), reader),
      ).rejects.toBeInstanceOf(NotFoundError);
    });
  });
});
