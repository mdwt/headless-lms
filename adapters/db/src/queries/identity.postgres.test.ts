import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { createFileUrls } from "@headless-lms/core/assets";
import type { NotificationSettingsCatalog } from "@headless-lms/core/identity";
import {
  deviceDetailSchema,
  deviceListItemSchema,
  profileDetailSchema,
} from "@headless-lms/core/schemas";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import { genId } from "@headless-lms/core/shared/id";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import { runMigrations } from "../migrate.js";
import { DrizzleIdentityQueries } from "./identity.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("identity queries on Postgres", () => {
  let pool: pg.Pool;
  let queries: DrizzleIdentityQueries;
  const org = genId("organization");
  const elsewhere = genId("organization");
  const sarah = { user: genId("user"), here: genId("orgUser"), there: genId("orgUser") };
  const james = { user: genId("user"), here: genId("orgUser") };
  const emma = { user: genId("user"), here: genId("orgUser") };
  const asSarah: QueryScope = { orgId: org, viewerId: sarah.here };
  const asSarahElsewhere: QueryScope = { orgId: elsewhere, viewerId: sarah.there };
  const asJames: QueryScope = { orgId: org, viewerId: james.here };
  const asEmma: QueryScope = { orgId: org, viewerId: emma.here };
  const photo = genId("asset");
  const devices = { phone: genId("device"), browser: genId("device"), tablet: genId("device") };
  const jamesPhone = genId("device");
  const fileUrls = createFileUrls((key) => `https://cdn.test/${key}`);
  const catalog: NotificationSettingsCatalog = {
    types: { defaults: () => [] },
    channels: { list: () => ["inApp"] },
  };

  async function device(
    orgId: string,
    id: string,
    userId: string,
    fields: {
      provider: "apns" | "fcm" | "webpush";
      token: string;
      keys?: [string, string];
      appId?: string;
      environment?: "production" | "sandbox";
      lastSeenAt: string;
    },
  ): Promise<void> {
    await pool.query(
      `insert into devices (org_id, id, user_id, provider, token, p256dh, auth, app_id, environment, last_seen_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        orgId,
        id,
        userId,
        fields.provider,
        fields.token,
        fields.keys?.[0] ?? null,
        fields.keys?.[1] ?? null,
        fields.appId ?? null,
        fields.environment ?? null,
        fields.lastSeenAt,
      ],
    );
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    queries = new DrizzleIdentityQueries(drizzle(pool), { fileUrls, notifications: catalog });
    for (const person of [sarah, james, emma]) {
      await pool.query("insert into users (id, external_id, email) values ($1, $2, $3)", [
        person.user,
        `ba_${person.user}`,
        `${person.user}@example.com`,
      ]);
    }
    for (const [id, name] of [
      [org, "Spanish in 90 Days"],
      [elsewhere, "Glass School"],
    ] as const) {
      await pool.query(
        "insert into organizations (id, name, slug, created_by) values ($1, $2, $1, $3)",
        [id, name, sarah.user],
      );
    }
    await pool.query(
      `insert into org_users (org_id, id, user_id, status) values
        ($1, $2, $3, 'active'), ($4, $5, $3, 'active'), ($1, $6, $7, 'active'), ($1, $8, $9, 'active')`,
      [
        org,
        sarah.here,
        sarah.user,
        elsewhere,
        sarah.there,
        james.here,
        james.user,
        emma.here,
        emma.user,
      ],
    );
    await pool.query(
      `insert into assets (org_id, id, key, kind, source, filename, content_type, status, uploaded_by)
       values ($1, $2, $2, 'image', 'member', 'me.png', 'image/png', 'ready', $3)`,
      [org, photo, sarah.here],
    );
    await pool.query(
      `insert into user_profiles (user_id, display_name, headline, bio, image_asset_org_id, image_asset_id, extra, created_at, updated_at)
       values ($1, 'Profe Sarah', 'Spanish teacher', 'Teaching since 2010', $2, $3, $4, '2026-02-01T09:00:00Z', '2026-03-01T09:00:00Z')`,
      [sarah.user, org, photo, JSON.stringify({ pronouns: "she/her" })],
    );
    await pool.query("insert into user_profiles (user_id, display_name) values ($1, 'James')", [
      james.user,
    ]);

    await device(org, devices.phone, sarah.user, {
      provider: "apns",
      token: "apns-token-1",
      appId: "com.spanishin90days.app",
      environment: "production",
      lastSeenAt: "2026-11-03T09:00:00Z",
    });
    await device(org, devices.browser, sarah.user, {
      provider: "webpush",
      token: "https://push.example.com/sub/1",
      keys: ["p256dh-key", "auth-secret"],
      lastSeenAt: "2026-11-05T09:00:00Z",
    });
    await device(org, devices.tablet, sarah.user, {
      provider: "fcm",
      token: "fcm-token-1",
      appId: "com.spanishin90days.android",
      lastSeenAt: "2026-09-01T09:00:00Z",
    });
    await device(org, jamesPhone, james.user, {
      provider: "fcm",
      token: "fcm-token-2",
      lastSeenAt: "2026-11-04T09:00:00Z",
    });
    await device(elsewhere, genId("device"), sarah.user, {
      provider: "fcm",
      token: "fcm-token-3",
      lastSeenAt: "2026-11-06T09:00:00Z",
    });
  });

  afterAll(async () => {
    await pool?.end();
  });

  describe("listMemberDevices", () => {
    it("lists the caller's devices in the organization, most recently seen first", async () => {
      const rows = await queries.listMemberDevices(asSarah);

      expect(rows).toEqual([
        {
          id: devices.browser,
          provider: "webpush",
          token: "https://push.example.com/sub/1",
          p256dh: "p256dh-key",
          auth: "auth-secret",
          appId: null,
          environment: null,
          lastSeenAt: new Date("2026-11-05T09:00:00Z"),
        },
        {
          id: devices.phone,
          provider: "apns",
          token: "apns-token-1",
          p256dh: null,
          auth: null,
          appId: "com.spanishin90days.app",
          environment: "production",
          lastSeenAt: new Date("2026-11-03T09:00:00Z"),
        },
        {
          id: devices.tablet,
          provider: "fcm",
          token: "fcm-token-1",
          p256dh: null,
          auth: null,
          appId: "com.spanishin90days.android",
          environment: null,
          lastSeenAt: new Date("2026-09-01T09:00:00Z"),
        },
      ]);
      for (const row of rows) {
        expect(deviceListItemSchema.parse(row)).toEqual(row);
      }
    });

    it("shows nobody another person's devices and keeps to the organization", async () => {
      expect((await queries.listMemberDevices(asJames)).map((row) => row.id)).toEqual([jamesPhone]);
      expect(await queries.listMemberDevices(asEmma)).toEqual([]);
      expect((await queries.listMemberDevices(asSarahElsewhere)).map((row) => row.token)).toEqual([
        "fcm-token-3",
      ]);
    });
  });

  describe("getMemberDevice", () => {
    it("reads one of the caller's devices in the shape of a list row", async () => {
      const [, listed] = await queries.listMemberDevices(asSarah);
      const found = await queries.getMemberDevice(devices.phone, asSarah);

      expect(found).toEqual(listed);
      expect(deviceDetailSchema.parse(found)).toEqual(found);
    });

    it("answers not found for another person's device, an unknown id and another organization", async () => {
      await expect(queries.getMemberDevice(jamesPhone, asSarah)).rejects.toThrow(NotFoundError);
      await expect(queries.getMemberDevice("dev_missing", asSarah)).rejects.toThrow(NotFoundError);
      await expect(queries.getMemberDevice(devices.phone, asSarahElsewhere)).rejects.toThrow(
        NotFoundError,
      );
    });
  });

  describe("getMemberProfile", () => {
    it("reads the caller's profile with the photo uploaded in the organization", async () => {
      const profile = await queries.getMemberProfile(asSarah);

      expect(profile).toEqual({
        userId: sarah.user,
        displayName: "Profe Sarah",
        headline: "Spanish teacher",
        bio: "Teaching since 2010",
        imageAssetId: photo,
        imageUrl: fileUrls.publicImage(org, sarah.here, photo),
        extra: { pronouns: "she/her" },
        createdAt: new Date("2026-02-01T09:00:00Z"),
        updatedAt: new Date("2026-03-01T09:00:00Z"),
      });
      expect(profileDetailSchema.parse(profile)).toEqual(profile);
    });

    it("shows no photo in an organization it was not uploaded in", async () => {
      const profile = await queries.getMemberProfile(asSarahElsewhere);

      expect(profile).toMatchObject({
        userId: sarah.user,
        displayName: "Profe Sarah",
        imageAssetId: null,
        imageUrl: null,
      });
    });

    it("reads a profile without a photo", async () => {
      const profile = await queries.getMemberProfile(asJames);

      expect(profile).toMatchObject({
        userId: james.user,
        displayName: "James",
        headline: null,
        imageAssetId: null,
        imageUrl: null,
        extra: {},
      });
      expect(profile.createdAt).toBeInstanceOf(Date);
    });

    it("reads an empty profile before one is saved", async () => {
      const profile = await queries.getMemberProfile(asEmma);

      expect(profile).toEqual({
        userId: emma.user,
        displayName: null,
        headline: null,
        bio: null,
        imageAssetId: null,
        imageUrl: null,
        extra: {},
        createdAt: null,
        updatedAt: null,
      });
      expect(profileDetailSchema.parse(profile)).toEqual(profile);
    });

    it("answers not found for a caller who is not in the organization", async () => {
      await expect(queries.getMemberProfile({ orgId: elsewhere, viewerId: james.here })).rejects.toThrow(
        NotFoundError,
      );
    });
  });
});
