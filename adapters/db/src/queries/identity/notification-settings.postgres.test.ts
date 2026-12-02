import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { createFileUrls } from "@headless-lms/core/assets";
import type {
  CommunityNotificationSettingsScope,
  NotificationSettingsCatalog,
} from "@headless-lms/core/identity";
import {
  communityNotificationSettingsSchema,
  notificationSettingsSchema,
} from "@headless-lms/core/schemas";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import { genId } from "@headless-lms/core/shared/id";
import type { NotificationCategory } from "@headless-lms/core/types";
import { runMigrations } from "../../migrate.js";
import { DrizzleIdentityQueries } from "../identity.js";

const url = process.env.TEST_DATABASE_URL;

const on = { default: true, locked: false };
const off = { default: false, locked: false };

const COMMUNITY_DEFAULTS: NotificationCategory[] = [
  {
    key: "mentions",
    covers: [{ type: "mention", reasons: ["mentioned"] }],
    channels: { inApp: on, email: on },
  },
  {
    key: "new_posts",
    perSpace: true,
    covers: [{ type: "post.published", reasons: ["space_member"] }],
    channels: { inApp: off },
  },
  {
    key: "review",
    covers: [{ type: "post.pending", reasons: ["moderator"] }],
    channels: { inApp: on },
  },
];

const ORG_DEFAULTS: NotificationCategory[] = [
  {
    key: "access",
    covers: [{ type: "access.granted", reasons: ["subject"] }],
    channels: { inApp: on, email: { default: true, locked: true } },
  },
];

describe.skipIf(!url)("notification settings queries on Postgres", () => {
  let pool: pg.Pool;
  let queries: DrizzleIdentityQueries;
  const org = genId("organization");
  const elsewhere = genId("organization");
  const run = genId("user").slice(-8).toLowerCase();
  const none = { org: false, content: [] };
  const people = {
    sarah: { user: genId("user"), id: genId("orgUser") },
    james: { user: genId("user"), id: genId("orgUser") },
  };
  const communities = { cohort: genId("community"), closed: genId("community") };
  const spaces = { lobby: genId("space"), secret: genId("space"), invited: genId("space") };
  const digest = { cadence: "weekly", weekday: 4, hour: 7, timeZone: "Europe/Madrid" };
  const catalog: NotificationSettingsCatalog = {
    types: { defaults: (list) => (list === "org" ? ORG_DEFAULTS : COMMUNITY_DEFAULTS) },
    channels: { list: () => ["inApp", "email"] },
  };
  const member = (
    viewerId: string,
    over: Partial<CommunityNotificationSettingsScope> = {},
  ): CommunityNotificationSettingsScope => ({
    orgId: org,
    viewerId,
    moderator: false,
    communities: { reads: none, moderates: none },
    ...over,
  });

  async function person(who: { user: string; id: string }, first: string) {
    await pool.query(
      "insert into users (id, external_id, email, first_name) values ($1, $2, $3, $4)",
      [who.user, `ba_${who.user}`, `${first.toLowerCase()}.${run}@example.com`, first],
    );
    await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
      org,
      who.id,
      who.user,
    ]);
  }

  async function setting(
    userId: string,
    fields: {
      community?: string;
      space?: string;
      category: string;
      channel: string;
      enabled: boolean;
    },
  ) {
    await pool.query(
      `insert into notification_settings (org_id, id, user_id, community_id, space_id, category, channel, enabled)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        org,
        genId("notificationSetting"),
        userId,
        fields.community ?? null,
        fields.space ?? null,
        fields.category,
        fields.channel,
        fields.enabled,
      ],
    );
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    queries = new DrizzleIdentityQueries(drizzle(pool), {
      fileUrls: createFileUrls((key) => `https://cdn.test/${key}`),
      notifications: catalog,
    });
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    for (const id of [org, elsewhere]) {
      await pool.query(
        "insert into organizations (id, name, slug, created_by) values ($1, 'Spanish in 90 Days', $1, $2)",
        [id, owner],
      );
    }
    await person(people.sarah, "Sarah");
    await person(people.james, "James");
    for (const [id, title] of [
      [communities.cohort, "Spring cohort"],
      [communities.closed, "Teachers"],
    ] as const) {
      await pool.query(
        "insert into content_items (org_id, id, type) values ($1, $2, 'community')",
        [org, id],
      );
      await pool.query(
        "insert into communities (org_id, id, title, slug, status) values ($1, $2, $3, $2, 'published')",
        [org, id, title],
      );
    }
    await pool.query(
      "insert into settings (org_id, namespace, scope_id, value) values ($1, 'content', $2, $3)",
      [org, communities.cohort, JSON.stringify({ digest })],
    );
    await pool.query(
      "insert into settings (org_id, namespace, scope_id, value) values ($1, 'content', $2, $3)",
      [
        org,
        communities.closed,
        JSON.stringify({
          notificationCategories: [
            {
              key: "announcements",
              covers: [{ type: "post.published", reasons: ["space_member"] }],
              channels: { email: on, sms: on },
            },
          ],
        }),
      ],
    );
    for (const [id, name, rule, seq] of [
      [spaces.invited, "Workshop", "by_invite", 2],
      [spaces.lobby, "Lobby", "all_members", 0],
      [spaces.secret, "Staff room", "by_invite", 1],
    ] as const) {
      await pool.query(
        "insert into spaces (org_id, id, community_id, name, seq, access_rule) values ($1, $2, $3, $4, $5, $6)",
        [org, id, communities.cohort, name, seq, rule],
      );
    }
    await pool.query(
      `insert into space_members (org_id, id, community_id, space_id, org_user_id, status)
       values ($1, $2, $3, $4, $5, 'active')`,
      [org, genId("spaceMember"), communities.cohort, spaces.invited, people.sarah.id],
    );
    await pool.query(
      `insert into entitlements (org_id, id, org_user_id, content_id, status, source)
       values ($1, $2, $3, $4, 'active', 'manual')`,
      [org, genId("entitlement"), people.sarah.id, communities.cohort],
    );

    await setting(people.sarah.user, {
      community: communities.cohort,
      category: "mentions",
      channel: "email",
      enabled: false,
    });
    await setting(people.sarah.user, {
      community: communities.cohort,
      space: spaces.invited,
      category: "new_posts",
      channel: "inApp",
      enabled: true,
    });
    await setting(people.sarah.user, { category: "access", channel: "inApp", enabled: false });
    await setting(people.james.user, {
      community: communities.cohort,
      category: "mentions",
      channel: "inApp",
      enabled: false,
    });
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  it("reads the community's categories with the caller's own settings and the spaces they can open", async () => {
    const found = await queries.getMemberCommunityNotificationSettings(
      communities.cohort,
      member(people.sarah.id),
    );

    expect(communityNotificationSettingsSchema.parse(found)).toEqual(found);
    expect(found.communityId).toBe(communities.cohort);
    expect(found.digest).toEqual(digest);
    expect(found.categories.map((category) => category.key)).toEqual(["mentions", "new_posts"]);
    expect(found.categories[0]!.channels).toEqual([
      { channel: "inApp", enabled: true, default: true, source: "default", locked: false },
      { channel: "email", enabled: false, default: true, source: "community", locked: false },
    ]);
    expect(found.categories[0]!.spaces).toBeNull();
    expect(found.categories[1]!.spaces).toEqual([
      {
        spaceId: spaces.lobby,
        name: "Lobby",
        channels: [
          { channel: "inApp", enabled: false, default: false, source: "default", locked: false },
        ],
      },
      {
        spaceId: spaces.invited,
        name: "Workshop",
        channels: [
          { channel: "inApp", enabled: true, default: false, source: "space", locked: false },
        ],
      },
    ]);
  });

  it("adds the moderator categories for a moderator, and every space for a reader", async () => {
    const found = await queries.getMemberCommunityNotificationSettings(
      communities.cohort,
      member(people.james.id, {
        moderator: true,
        communities: { reads: { org: false, content: [communities.cohort] }, moderates: none },
      }),
    );

    expect(found.categories.map((category) => category.key)).toEqual([
      "mentions",
      "new_posts",
      "review",
    ]);
    expect(found.categories[0]!.channels[0]).toMatchObject({
      channel: "inApp",
      enabled: false,
      source: "community",
    });
    expect(found.categories[1]!.spaces?.map((space) => space.name)).toEqual([
      "Lobby",
      "Staff room",
      "Workshop",
    ]);
  });

  it("uses a stored category list, keeping only the configured channels", async () => {
    const found = await queries.getMemberCommunityNotificationSettings(
      communities.closed,
      member(people.james.id, {
        communities: { reads: { org: true, content: [] }, moderates: none },
      }),
    );

    expect(found.digest).toBeNull();
    expect(found.categories).toEqual([
      {
        key: "announcements",
        perSpace: false,
        channels: [
          { channel: "email", enabled: true, default: true, source: "default", locked: false },
        ],
        spaces: null,
      },
    ]);
  });

  it("refuses a community the caller cannot open, or in another organization, as not found", async () => {
    for (const [communityId, scope] of [
      [communities.closed, member(people.sarah.id)],
      [genId("community"), member(people.sarah.id)],
      [communities.cohort, { ...member(people.sarah.id), orgId: elsewhere }],
    ] as const) {
      await expect(
        queries.getMemberCommunityNotificationSettings(communityId, scope),
      ).rejects.toBeInstanceOf(NotFoundError);
    }
  });

  it("reads the organization's categories against the caller's settings outside any community", async () => {
    const sarah = await queries.getMemberNotificationSettings({
      orgId: org,
      viewerId: people.sarah.id,
      moderator: false,
    });
    const james = await queries.getMemberNotificationSettings({
      orgId: org,
      viewerId: people.james.id,
      moderator: false,
    });

    expect(notificationSettingsSchema.parse(sarah)).toEqual(sarah);
    expect(sarah.categories).toEqual([
      {
        key: "access",
        perSpace: false,
        channels: [
          { channel: "inApp", enabled: false, default: true, source: "community", locked: false },
          { channel: "email", enabled: true, default: true, source: "locked", locked: true },
        ],
        spaces: null,
      },
    ]);
    expect(james.categories[0]!.channels[0]).toMatchObject({ enabled: true, source: "default" });
  });
});
