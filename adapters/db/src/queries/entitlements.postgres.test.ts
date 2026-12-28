import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { createFileUrls } from "@headless-lms/core/assets";
import type { EntitlementScope, EntitlementsScope } from "@headless-lms/core/entitlements";
import { orgRoleSet } from "@headless-lms/core/organizations";
import {
  courseLearnersPageSchema,
  enrollmentPointSchema,
  entitlementListItemSchema,
  eventAttendeeSchema,
} from "@headless-lms/core/schemas";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import { genId } from "@headless-lms/core/shared/id";
import type {
  CourseLearnersQuery,
  EntitlementSort,
  EntitlementsQuery,
} from "@headless-lms/core/types";
import { runMigrations } from "../migrate.js";
import { DrizzleEntitlementsQueries } from "./entitlements.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("entitlements queries on Postgres", () => {
  let pool: pg.Pool;
  let queries: DrizzleEntitlementsQueries;
  const org = genId("organization");
  const elsewhere = genId("organization");
  const run = genId("user").slice(-8).toLowerCase();
  const emailOf = (name: string) => `${name}.${run}@example.com`;
  const nobody = { reads: { org: false, content: [] }, moderates: { org: false, content: [] } };
  const scope = { orgId: org, viewerId: "ou_viewer", communities: nobody };
  const staff: EntitlementsScope = { ...scope, item: null };
  const people = {
    sarah: genId("orgUser"),
    james: genId("orgUser"),
    emma: genId("orgUser"),
    isla: genId("orgUser"),
    oliver: genId("orgUser"),
    lucy: genId("orgUser"),
    tom: genId("orgUser"),
    ruby: genId("orgUser"),
  };
  const outsider = genId("orgUser");
  const items = {
    course: genId("course"),
    download: genId("download"),
    event: genId("event"),
    trend: genId("course"),
  };
  const bundles = { pass: genId("bundle"), trend: genId("bundle") };
  const lessons = [genId("activity"), genId("activity"), genId("activity")];
  const photo = genId("asset");
  const fileUrls = createFileUrls((key) => `https://cdn.test/${key}`);
  let owner: string;

  async function person(
    orgId: string,
    orgUserId: string,
    name: string,
    names: [string | null, string | null],
    status: "active" | "invited" = "active",
  ): Promise<string> {
    const userId = genId("user");
    await pool.query(
      "insert into users (id, email, first_name, last_name) values ($1, $2, $3, $4)",
      [userId, emailOf(name), names[0], names[1]],
    );
    await pool.query(
      "insert into org_users (org_id, id, user_id, status) values ($1, $2, $3, $4)",
      [orgId, orgUserId, userId, status],
    );
    return userId;
  }

  async function item(
    orgId: string,
    id: string,
    type: "course" | "download" | "event",
    title: string,
  ): Promise<void> {
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, $3)", [
      orgId,
      id,
      type,
    ]);
    if (type === "event") {
      await pool.query(
        `insert into events (org_id, id, title, status, starts_at, ends_at, time_zone)
         values ($1, $2, $3, 'published', now() + interval '1 day', now() + interval '2 days', 'UTC')`,
        [orgId, id, title],
      );
      return;
    }
    await pool.query(
      `insert into ${type === "course" ? "courses" : "downloads"} (org_id, id, title, slug) values ($1, $2, $3, $2)`,
      [orgId, id, title],
    );
  }

  async function grant(
    orgUserId: string,
    target: { contentId?: string; bundleId?: string },
    grantedAt: string,
    options: { source?: string; state?: "active" | "expired" | "revoked"; orgId?: string } = {},
  ): Promise<void> {
    const state = options.state ?? "active";
    const relative = /^-?\d+ days?$/.test(grantedAt);
    await pool.query(
      `insert into entitlements (org_id, id, org_user_id, content_id, bundle_id, status, source, granted_at, expires_at, revoked_at)
       values ($1, $2, $3, $4, $5, $6, $7, ${relative ? "now() + $8::interval" : "$8::timestamptz"}, $9, $10)`,
      [
        options.orgId ?? org,
        genId("entitlement"),
        orgUserId,
        target.contentId ?? null,
        target.bundleId ?? null,
        state === "revoked" ? "revoked" : "active",
        options.source ?? "manual",
        grantedAt,
        state === "expired" ? "2020-06-01T09:00:00Z" : null,
        state === "revoked" ? "2020-05-06T12:00:00Z" : null,
      ],
    );
  }

  async function progress(
    orgUserId: string,
    target: ["activity" | "course", string],
    updatedAt: string,
    done: boolean,
  ): Promise<void> {
    await pool.query(
      `insert into progress_records (org_id, id, org_user_id, target_type, target_id, completed_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [org, genId("progress"), orgUserId, target[0], target[1], done ? updatedAt : null, updatedAt],
    );
  }

  const nameOf = (orgUserId: string) =>
    Object.entries(people).find(([, id]) => id === orgUserId)?.[0] ?? orgUserId;

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    queries = new DrizzleEntitlementsQueries(drizzle(pool), { fileUrls, roles: orgRoleSet() });
    owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    for (const [id, name] of [
      [org, "Pottery School"],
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
    const isla = await person(org, people.isla, "isla", ["Isla", "Moore"], "invited");
    await person(org, people.oliver, "oliver", ["Oliver", "Reed"]);
    const lucy = await person(org, people.lucy, "lucy", [null, null]);
    await person(org, people.tom, "tom", ["Tom", "Baker"]);
    await person(org, people.ruby, "ruby", ["Ruby", "Fox"]);
    await person(elsewhere, outsider, "piper", ["Piper", "Glass"]);
    await pool.query(
      "insert into invites (org_id, id, email, role, status, invited_by) values ($1, $2, $3, 'member', 'pending', $4)",
      [org, genId("invite"), emailOf("isla").toUpperCase(), owner],
    );
    await pool.query(
      `insert into assets (org_id, id, key, kind, filename, content_type, status, uploaded_by)
       values ($1, $2, $2, 'image', 'me.png', 'image/png', 'ready', $3)`,
      [org, photo, people.sarah],
    );
    await pool.query(
      "insert into user_profiles (user_id, display_name, image_asset_org_id, image_asset_id) values ($1, 'Profe Sarah', $2, $3)",
      [sarah, org, photo],
    );
    await pool.query("insert into user_profiles (user_id, display_name) values ($1, 'Isla M')", [
      isla,
    ]);
    await pool.query("insert into user_profiles (user_id, display_name) values ($1, '  ')", [lucy]);

    await item(org, items.course, "course", "Wheel Throwing");
    await item(org, items.download, "download", "Glaze Recipes");
    await item(org, items.event, "event", "Open Studio Night");
    await item(org, items.trend, "course", "Kiln Firing");
    await item(elsewhere, items.course, "course", "Glass Blowing");
    await item(elsewhere, items.event, "event", "Glass Night");
    for (const [id, name, held] of [
      [bundles.pass, "Studio Pass", [items.course, items.event]],
      [bundles.trend, "Kiln Pass", [items.trend]],
    ] as const) {
      await pool.query("insert into bundles (org_id, id, name) values ($1, $2, $3)", [
        org,
        id,
        name,
      ]);
      for (const contentId of held) {
        await pool.query(
          "insert into bundle_items (org_id, bundle_id, content_id) values ($1, $2, $3)",
          [org, id, contentId],
        );
      }
    }
    const moduleId = genId("module");
    await pool.query(
      "insert into modules (org_id, id, course_id, title, seq) values ($1, $2, $3, 'Week 1', 1)",
      [org, moduleId, items.course],
    );
    for (const [index, lesson] of lessons.entries()) {
      await pool.query(
        "insert into activities (org_id, id, module_id, course_id, seq, settings) values ($1, $2, $3, $4, $5, $6)",
        [org, lesson, moduleId, items.course, index + 1, JSON.stringify({ published: index < 2 })],
      );
    }

    await grant(people.tom, { bundleId: bundles.pass }, "2020-02-20T09:00:00Z");
    await grant(people.james, { contentId: items.course }, "2020-03-01T09:00:00Z");
    await grant(people.james, { bundleId: bundles.pass }, "2020-03-02T09:00:00Z", {
      source: "checkout",
    });
    await grant(people.emma, { contentId: items.download }, "2020-03-03T09:00:00Z");
    await grant(people.emma, { contentId: items.course }, "2020-03-04T09:00:00Z", {
      source: "automation",
      state: "expired",
    });
    await grant(people.isla, { contentId: items.course }, "2020-03-05T09:00:00Z");
    await grant(people.isla, { contentId: items.event }, "2020-03-06T09:00:00Z", {
      source: "self",
    });
    await grant(people.oliver, { contentId: items.course }, "2020-03-07T09:00:00Z", {
      state: "revoked",
    });
    await grant(people.oliver, { bundleId: bundles.pass }, "2020-03-08T09:00:00Z", {
      state: "expired",
    });
    await grant(people.lucy, { contentId: items.event }, "2020-03-09T09:00:00Z", {
      source: "self",
    });
    await grant(people.ruby, { contentId: items.course }, "2020-03-10T09:00:00Z", {
      state: "revoked",
    });
    await grant(people.sarah, { contentId: items.event }, "2020-03-11T09:00:00Z", {
      source: "checkout",
    });
    await grant(people.ruby, { contentId: items.event }, "2020-03-12T09:00:00Z", {
      source: "automation",
    });
    await grant(outsider, { contentId: items.course }, "2020-03-01T09:00:00Z", {
      orgId: elsewhere,
    });
    await grant(outsider, { contentId: items.event }, "0 days", { orgId: elsewhere });

    await grant(people.sarah, { contentId: items.trend }, "0 days");
    await grant(people.james, { bundleId: bundles.trend }, "0 days");
    await grant(people.emma, { contentId: items.trend }, "-2 days", { state: "revoked" });
    await grant(people.tom, { contentId: items.trend }, "-40 days");

    await progress(people.james, ["activity", lessons[0]!], "2020-05-20T09:00:00Z", true);
    await progress(people.james, ["activity", lessons[1]!], "2020-05-21T09:00:00Z", true);
    await progress(people.james, ["activity", lessons[2]!], "2020-05-28T09:00:00Z", true);
    await progress(people.james, ["course", items.course], "2020-05-22T09:00:00Z", true);
    await progress(people.tom, ["activity", lessons[0]!], "2020-05-25T09:00:00Z", false);
    await progress(people.emma, ["activity", lessons[0]!], "2020-05-08T09:00:00Z", true);
  });

  afterAll(async () => {
    await pool?.end();
  });

  describe("listEntitlements", () => {
    const list = (query: Partial<EntitlementsQuery> = {}, as: EntitlementsScope = staff) =>
      queries.listEntitlements({ page: 1, pageSize: 50, ...query }, as);
    const shown = (rows: { orgUserId: string; target: { title: string } }[]) =>
      rows.map((row) => [nameOf(row.orgUserId), row.target.title]);
    const course = (query: Partial<EntitlementsQuery> = {}, as: EntitlementsScope = staff) =>
      list({ contentId: items.course, ...query }, as);

    it("returns each grant with its holder, its status now and what it opens, as the schema says", async () => {
      const page = await list({ orgUserId: people.james, sort: "contentTitle" });

      expect(page).toMatchObject({ total: 3, page: 1, pageSize: 50 });
      for (const row of page.rows) {
        expect(entitlementListItemSchema.parse(row)).toEqual(row);
      }
      expect(page.rows[1]).toMatchObject({
        orgId: org,
        orgUserId: people.james,
        bundleId: bundles.pass,
        contentId: null,
        status: "active",
        source: "checkout",
        grantedAt: new Date("2020-03-02T09:00:00Z"),
        expiresAt: null,
        revokedAt: null,
        firstName: "James",
        lastName: "Park",
        email: emailOf("james"),
        image: null,
        target: { type: "bundle", id: bundles.pass, title: "Studio Pass" },
      });
      expect(page.rows.map((row) => row.target)).toEqual([
        { type: "bundle", id: bundles.trend, title: "Kiln Pass" },
        { type: "bundle", id: bundles.pass, title: "Studio Pass" },
        { type: "course", id: items.course, title: "Wheel Throwing" },
      ]);
    });

    it("shows the photo a holder set, and an invited holder by the invite email only", async () => {
      const sarah = await list({ orgUserId: people.sarah, contentId: items.event });
      const isla = await list({ orgUserId: people.isla });

      expect(sarah.rows[0]?.image).toBe(fileUrls.publicImage(org, people.sarah, photo));
      expect(isla.rows.map((row) => [row.firstName, row.lastName, row.email, row.image])).toEqual([
        [null, null, emailOf("isla").toUpperCase(), null],
        [null, null, emailOf("isla").toUpperCase(), null],
      ]);
    });

    it("reads the status from the revoke and the expiry, and filters by it", async () => {
      const all = await course({ sort: "grantedAt" });

      expect(all.rows.map((row) => [nameOf(row.orgUserId), row.status])).toEqual([
        ["james", "active"],
        ["emma", "expired"],
        ["isla", "active"],
        ["oliver", "revoked"],
        ["ruby", "revoked"],
      ]);
      expect(all.rows[3]?.revokedAt).toEqual(new Date("2020-05-06T12:00:00Z"));
      expect(shown((await course({ status: ["expired"] })).rows)).toEqual([
        ["emma", "Wheel Throwing"],
      ]);
      expect((await list({ status: ["revoked"] })).total).toBe(3);
      expect((await list({ status: ["revoked", "expired"] })).total).toBe(
        3 + (await list({ status: ["expired"] })).total,
      );
      expect((await list({ status: ["active"], orgUserId: people.oliver })).total).toBe(0);
    });

    it("filters by person, content item, bundle, target type and source", async () => {
      expect((await list({ orgUserId: people.emma })).total).toBe(3);
      expect((await course()).total).toBe(5);
      expect(shown((await list({ bundleId: bundles.pass, sort: "grantedAt" })).rows)).toEqual([
        ["tom", "Studio Pass"],
        ["james", "Studio Pass"],
        ["oliver", "Studio Pass"],
      ]);
      expect(shown((await list({ type: "download" })).rows)).toEqual([["emma", "Glaze Recipes"]]);
      expect((await list({ type: "event" })).total).toBe(4);
      expect(shown((await list({ source: ["checkout"], sort: "grantedAt" })).rows)).toEqual([
        ["james", "Studio Pass"],
        ["sarah", "Open Studio Night"],
      ]);
      expect((await list({ source: ["self"], type: "event" })).total).toBe(2);
      expect((await list({ source: ["checkout", "self"] })).total).toBe(
        (await list({ source: ["checkout"] })).total + (await list({ source: ["self"] })).total,
      );
    });

    it("keeps the grants that end by a time, leaving out the ones that never expire", async () => {
      const by = new Date("2021-01-01T00:00:00Z");
      const ending = await list({ expiresBefore: by });

      expect(ending.total).toBeGreaterThan(0);
      expect(ending.total).toBe((await list({ status: ["expired"] })).total);
      for (const row of ending.rows) {
        expect(row.expiresAt).not.toBeNull();
        expect(row.expiresAt!.getTime()).toBeLessThanOrEqual(by.getTime());
      }
      expect((await list({ expiresBefore: new Date("2020-01-01T00:00:00Z") })).total).toBe(0);
      expect((await list({ status: ["active"], expiresBefore: by })).total).toBe(0);
    });

    it("searches the holder's name and email and the title of what the grant opens", async () => {
      expect(shown((await list({ search: "park", sort: "contentTitle" })).rows)).toEqual([
        ["james", "Kiln Pass"],
        ["james", "Studio Pass"],
        ["james", "Wheel Throwing"],
      ]);
      expect((await list({ search: "james pa" })).total).toBe(3);
      expect((await list({ search: `emma.${run}` })).total).toBe(3);
      expect((await list({ search: "GLAZE" })).total).toBe(1);
      expect((await list({ search: "studio" })).total).toBe(7);
      expect((await list({ search: "moore" })).total).toBe(0);
      expect((await list({ search: "Isla M" })).total).toBe(0);
      expect((await list({ search: `isla.${run}` })).total).toBe(2);
      expect((await list({ search: "100%" })).total).toBe(0);
    });

    it("sorts by date by default, newest first, and by each sort key", async () => {
      const newest = await course();
      const byTitle = (await list({ orgUserId: people.emma, sort: "contentTitle" })).rows;
      const byName = await course({ sort: "firstName" });
      const byLastName = await course({ sort: "-lastName" });
      const byStatus = await course({ sort: "status" });

      expect(newest.rows.map((row) => nameOf(row.orgUserId))).toEqual([
        "ruby",
        "oliver",
        "isla",
        "emma",
        "james",
      ]);
      expect(byTitle.map((row) => row.target.title)).toEqual([
        "Glaze Recipes",
        "Kiln Firing",
        "Wheel Throwing",
      ]);
      expect(
        (await list({ orgUserId: people.emma, sort: "-contentTitle" })).rows.map(
          (row) => row.target.title,
        ),
      ).toEqual(["Wheel Throwing", "Kiln Firing", "Glaze Recipes"]);
      expect(byName.rows.map((row) => row.firstName)).toEqual([
        "Emma",
        "James",
        "Oliver",
        "Ruby",
        null,
      ]);
      expect(byLastName.rows.map((row) => row.lastName)).toEqual([
        "Stone",
        "Reed",
        "Park",
        "Fox",
        null,
      ]);
      expect(byStatus.rows.map((row) => row.status)).toEqual([
        "active",
        "active",
        "expired",
        "revoked",
        "revoked",
      ]);
    });

    it("pages the same rows in the same order one at a time as all at once, whatever the sort", async () => {
      const sorts: EntitlementSort[] = [
        "grantedAt",
        "-grantedAt",
        "expiresAt",
        "-expiresAt",
        "status",
        "-status",
        "source",
        "-source",
        "firstName",
        "-firstName",
        "lastName",
        "-lastName",
        "email",
        "-email",
        "contentTitle",
        "-contentTitle",
      ];
      for (const sort of sorts) {
        const all = await list({ sort });
        const single = [];
        for (let page = 1; page <= all.total; page++) {
          single.push(...(await list({ sort, page, pageSize: 1 })).rows);
        }
        expect(
          single.map((row) => row.id),
          sort,
        ).toEqual(all.rows.map((row) => row.id));
        expect(new Set(single.map((row) => row.id)).size, sort).toBe(17);
      }
      expect(await list({ page: 9, pageSize: 5 })).toMatchObject({ rows: [], total: 17 });
    });

    it("opens one item's grants, with the people, to a caller who holds the item's people permission", async () => {
      const instructor: EntitlementsScope = {
        ...scope,
        item: { id: items.course, types: ["course"] },
      };
      const page = await course({ sort: "grantedAt" }, instructor);

      expect(page.total).toBe(5);
      expect(page.rows.map((row) => row.firstName)).toEqual([
        "James",
        "Emma",
        null,
        "Oliver",
        "Ruby",
      ]);
      expect(page.rows[0]?.email).toBe(emailOf("james"));
      expect((await list({}, instructor)).total).toBe(5);
      expect((await list({ contentId: items.download }, instructor)).total).toBe(0);
      const host: EntitlementsScope = { ...scope, item: { id: items.event, types: ["event"] } };
      expect((await list({}, host)).rows.every((row) => row.contentId === items.event)).toBe(true);
    });

    it("answers not found when the item is not of a type the caller holds the people permission for", async () => {
      for (const item of [
        { id: items.download, types: ["course" as const] },
        { id: items.event, types: ["course" as const, "community" as const] },
        { id: genId("course"), types: ["course" as const] },
      ]) {
        await expect(list({}, { ...scope, item })).rejects.toBeInstanceOf(NotFoundError);
      }
    });

    it("reads one organization only", async () => {
      const theirs = await list({}, { ...staff, orgId: elsewhere });

      expect(theirs.total).toBe(2);
      expect(theirs.rows.map((row) => row.target.title).sort()).toEqual([
        "Glass Blowing",
        "Glass Night",
      ]);
      expect((await list({ orgUserId: outsider })).total).toBe(0);
      expect((await list({ search: "glass" })).total).toBe(0);
    });
  });

  describe("getEntitlement", () => {
    const none = { org: false, content: [] };
    const reach = (over: Partial<EntitlementScope["items"]> = {}): EntitlementScope["items"] => ({
      course: none,
      event: none,
      ...over,
    });
    const as = (over: Partial<EntitlementScope> = {}): EntitlementScope => ({
      ...scope,
      everyGrant: false,
      items: reach(),
      ...over,
    });

    it("returns the grant as listEntitlements lists it to a reader of every grant", async () => {
      const [row] = (
        await queries.listEntitlements({ page: 1, pageSize: 1, contentId: items.event }, staff)
      ).rows;
      const one = await queries.getEntitlement(row!.id, as({ everyGrant: true }));

      expect(entitlementListItemSchema.parse(one)).toEqual(one);
      expect(one).toEqual(row);
    });

    it("shows a grant with its holder to the holder and to a reader of the event, and to nobody else", async () => {
      const [row] = (
        await queries.listEntitlements({ page: 1, pageSize: 1, contentId: items.event }, staff)
      ).rows;
      const grant = row!;
      const holder = await queries.getEntitlement(grant.id, as({ viewerId: grant.orgUserId }));
      const host = await queries.getEntitlement(
        grant.id,
        as({ items: reach({ event: { org: false, content: [items.event] } }) }),
      );

      expect(holder).toEqual(grant);
      expect(host).toEqual(grant);
      expect(host.email).not.toBeNull();
      await expect(queries.getEntitlement(grant.id, as())).rejects.toBeInstanceOf(NotFoundError);
      await expect(
        queries.getEntitlement(grant.id, as({ items: reach({ course: { org: true, content: [] } }) })),
      ).rejects.toBeInstanceOf(NotFoundError);
      await expect(
        queries.getEntitlement(
          grant.id,
          as({ communities: { reads: { org: true, content: [] }, moderates: { org: true, content: [] } } }),
        ),
      ).rejects.toBeInstanceOf(NotFoundError);
      await expect(
        queries.getEntitlement(
          grant.id,
          as({ items: reach({ event: { org: false, content: [items.course] } }) }),
        ),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it("finds no grant of another organization", async () => {
      const [theirs] = (
        await queries.listEntitlements({ page: 1, pageSize: 1 }, { ...staff, orgId: elsewhere })
      ).rows;

      await expect(queries.getEntitlement(theirs!.id, as({ everyGrant: true }))).rejects.toBeInstanceOf(
        NotFoundError,
      );
      await expect(
        queries.getEntitlement(genId("entitlement"), as({ everyGrant: true })),
      ).rejects.toBeInstanceOf(NotFoundError);
    });
  });

  describe("listEventAttendees", () => {
    const attendees = (page = 1, pageSize = 20) =>
      queries.listEventAttendees(items.event, { page, pageSize }, scope);

    it("lists each person who can open the event once, by grant date, with how they got their place", async () => {
      const page = await attendees();

      expect(page).toMatchObject({ total: 6, page: 1, pageSize: 20 });
      for (const row of page.rows) {
        expect(eventAttendeeSchema.parse(row)).toEqual(row);
      }
      expect(
        page.rows.map((row) => [nameOf(row.orgUserId), row.source, row.grantedAt.toISOString()]),
      ).toEqual([
        ["tom", "bundle", "2020-02-20T09:00:00.000Z"],
        ["james", "bundle", "2020-03-02T09:00:00.000Z"],
        ["isla", "self", "2020-03-06T09:00:00.000Z"],
        ["lucy", "self", "2020-03-09T09:00:00.000Z"],
        ["sarah", "manual", "2020-03-11T09:00:00.000Z"],
        ["ruby", "automation", "2020-03-12T09:00:00.000Z"],
      ]);
    });

    it("names each attendee and shows the photo they set", async () => {
      const page = await attendees();

      expect(page.rows.map((row) => [row.name, row.avatarUrl])).toEqual([
        ["Tom Baker", null],
        ["James Park", null],
        ["A member", null],
        ["A member", null],
        ["Profe Sarah", fileUrls.publicImage(org, people.sarah, photo)],
        ["Ruby Fox", null],
      ]);
      expect(page.rows[0]?.email).toBe(emailOf("tom"));
      expect(page.rows[1]?.email).toBe(emailOf("james"));
    });

    it("reads the source and date of the grant to the event itself before a bundle's", async () => {
      await grant(people.tom, { contentId: items.event }, "2020-04-01T09:00:00Z", {
        source: "self",
      });
      try {
        const page = await attendees();
        const tom = page.rows.find((row) => row.orgUserId === people.tom);

        expect(page.total).toBe(6);
        expect(tom).toMatchObject({
          source: "self",
          grantedAt: new Date("2020-04-01T09:00:00Z"),
        });
        expect(page.rows.at(-1)?.orgUserId).toBe(people.tom);
      } finally {
        await pool.query(
          "delete from entitlements where org_id = $1 and org_user_id = $2 and content_id = $3",
          [org, people.tom, items.event],
        );
      }
    });

    it("pages, and keeps the total on a page past the end", async () => {
      const second = await attendees(2, 2);

      expect(second.rows.map((row) => nameOf(row.orgUserId))).toEqual(["isla", "lucy"]);
      expect(second.total).toBe(6);
      expect(await attendees(9, 2)).toMatchObject({ rows: [], total: 6, page: 9, pageSize: 2 });
    });

    it("answers not found for an event the organization does not have", async () => {
      await expect(
        queries.listEventAttendees(genId("event"), { page: 1, pageSize: 20 }, scope),
      ).rejects.toBeInstanceOf(NotFoundError);
      await expect(
        queries.listEventAttendees(items.course, { page: 1, pageSize: 20 }, scope),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it("reads one organization only", async () => {
      const theirs = await queries.listEventAttendees(
        items.event,
        { page: 1, pageSize: 20 },
        { orgId: elsewhere, viewerId: "ou_viewer" },
      );

      expect(theirs.rows.map((row) => [row.orgUserId, row.name, row.source])).toEqual([
        [outsider, "Piper Glass", "manual"],
      ]);
    });
  });

  describe("listCourseLearners", () => {
    const learners = (query: Partial<CourseLearnersQuery> = {}) =>
      queries.listCourseLearners(items.course, { page: 1, pageSize: 20, ...query }, scope);
    const names = (rows: { id: string }[]) => rows.map((row) => nameOf(row.id));

    it("lists one row per person a grant opens the course to, with that grant and their progress", async () => {
      const page = await learners();

      expect(courseLearnersPageSchema.parse(page)).toEqual(page);
      expect(page).toMatchObject({ total: 6, page: 1, pageSize: 20 });
      expect(page.counts).toEqual({ active: 3, expired: 2, revoked: 1 });
      expect(names(page.rows)).toEqual(["emma", "james", "oliver", "ruby", "tom", "isla"]);
      expect(page.rows[1]).toEqual({
        id: people.james,
        firstName: "James",
        lastName: "Park",
        email: emailOf("james"),
        image: null,
        contentId: null,
        bundleId: bundles.pass,
        status: "active",
        source: "checkout",
        grantedAt: new Date("2020-03-02T09:00:00Z"),
        expiresAt: null,
        revokedAt: null,
        totalActivities: 2,
        completedActivities: 2,
        progress: 100,
        lastActivityAt: new Date("2020-05-22T09:00:00Z"),
        completedAt: new Date("2020-05-22T09:00:00Z"),
      });
    });

    it("shows the active grant before an expired one, and an expired one before a revoked one", async () => {
      const page = await learners();
      const of = (id: string) => page.rows.find((row) => row.id === id);

      expect(of(people.oliver)).toMatchObject({ status: "expired", revokedAt: null });
      expect(of(people.oliver)?.expiresAt).toEqual(new Date("2020-06-01T09:00:00Z"));
      expect(of(people.ruby)).toMatchObject({
        status: "revoked",
        revokedAt: new Date("2020-05-06T12:00:00Z"),
      });
      expect(of(people.tom)).toMatchObject({ status: "active", source: "manual" });
      expect(of(people.isla)).toMatchObject({
        firstName: null,
        lastName: null,
        email: emailOf("isla").toUpperCase(),
      });
    });

    it("carries the content item or bundle of the grant each row shows", async () => {
      const page = await learners();
      const of = (id: string) => page.rows.find((row) => row.id === id);

      expect(of(people.tom)).toMatchObject({ contentId: null, bundleId: bundles.pass });
      expect(of(people.isla)).toMatchObject({ contentId: items.course, bundleId: null });
      expect(of(people.emma)).toMatchObject({ contentId: items.course, bundleId: null });
      expect(of(people.oliver)).toMatchObject({ contentId: null, bundleId: bundles.pass });
    });

    it("counts progress over the published activities only", async () => {
      const page = await learners();
      const of = (id: string) => page.rows.find((row) => row.id === id);

      expect(of(people.emma)).toMatchObject({
        completedActivities: 1,
        progress: 50,
        lastActivityAt: new Date("2020-05-08T09:00:00Z"),
        completedAt: null,
      });
      expect(of(people.tom)).toMatchObject({
        completedActivities: 0,
        progress: 0,
        lastActivityAt: new Date("2020-05-25T09:00:00Z"),
      });
      expect(of(people.ruby)).toMatchObject({ completedActivities: 0, lastActivityAt: null });
    });

    it("filters by grant status and totals that status, keeping every count", async () => {
      const page = await learners({ status: "active" });

      expect(names(page.rows)).toEqual(["james", "tom", "isla"]);
      expect(page.total).toBe(3);
      expect(page.counts).toEqual({ active: 3, expired: 2, revoked: 1 });
    });

    it("counts only the learners the search matches", async () => {
      const page = await learners({ search: "ver re" });

      expect(names(page.rows)).toEqual(["oliver"]);
      expect(page.counts).toEqual({ active: 0, expired: 1, revoked: 0 });
      expect((await learners({ search: `isla.${run}` })).total).toBe(1);
      expect((await learners({ search: "moore" })).total).toBe(0);
      expect((await learners({ search: "tom baker" })).total).toBe(1);
    });

    it("sorts by name, grant date, last activity and progress", async () => {
      expect(names((await learners({ sort: "-name" })).rows)).toEqual([
        "tom",
        "ruby",
        "oliver",
        "james",
        "emma",
        "isla",
      ]);
      expect(names((await learners({ sort: "-grantedAt" })).rows).slice(0, 2)).toEqual([
        "ruby",
        "oliver",
      ]);
      const active = await learners({ sort: "-lastActivityAt" });
      expect(names(active.rows).slice(0, 3)).toEqual(["tom", "james", "emma"]);
      expect(active.rows.slice(3).every((row) => row.lastActivityAt === null)).toBe(true);
      expect(names((await learners({ sort: "lastActivityAt" })).rows).slice(0, 3)).toEqual([
        "emma",
        "james",
        "tom",
      ]);
      expect(names((await learners({ sort: "-progress", pageSize: 2 })).rows)).toEqual([
        "james",
        "emma",
      ]);
    });

    it("pages the same rows one at a time as all at once", async () => {
      const all = await learners({ sort: "grantedAt" });
      const single = [];
      for (let page = 1; page <= all.total; page++) {
        single.push(...(await learners({ sort: "grantedAt", page, pageSize: 1 })).rows);
      }

      expect(names(single)).toEqual(names(all.rows));
      expect(await learners({ page: 5, pageSize: 5 })).toMatchObject({
        rows: [],
        total: 6,
        counts: { active: 3, expired: 2, revoked: 1 },
      });
    });

    it("answers not found for a course the organization does not have", async () => {
      await expect(
        queries.listCourseLearners(genId("course"), { page: 1, pageSize: 20 }, scope),
      ).rejects.toBeInstanceOf(NotFoundError);
      await expect(
        queries.listCourseLearners(items.download, { page: 1, pageSize: 20 }, scope),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it("reads one organization only, and a course with no activities", async () => {
      const theirs = await queries.listCourseLearners(
        items.course,
        { page: 1, pageSize: 20 },
        { orgId: elsewhere, viewerId: "ou_viewer" },
      );

      expect(theirs.rows).toMatchObject([
        { id: outsider, firstName: "Piper", totalActivities: 0, progress: 0 },
      ]);
      expect(theirs.counts).toEqual({ active: 1, expired: 0, revoked: 0 });
    });
  });

  describe("listEnrollmentSeries", () => {
    const itemScope = (id: string) => ({ ...scope, item: { id, types: ["course" as const] } });
    it("counts the grants made on each day of the window, with a point for every day", async () => {
      const series = await queries.listEnrollmentSeries({ days: 3 }, { ...scope, item: null });

      for (const point of series) {
        expect(enrollmentPointSchema.parse(point)).toEqual(point);
      }
      expect(series.map((point) => point.count)).toEqual([1, 0, 2]);
      expect(series.at(-1)?.date).toBe(new Date().toISOString().slice(0, 10));
      expect(series.map((point) => point.date)).toEqual(
        [...series.map((point) => point.date)].sort(),
      );
    });

    it("reaches as far back as the days asked for", async () => {
      const month = await queries.listEnrollmentSeries({ days: 30 }, { ...scope, item: null });
      const longer = await queries.listEnrollmentSeries({ days: 45 }, { ...scope, item: null });
      const total = (points: { count: number }[]) =>
        points.reduce((sum, point) => sum + point.count, 0);

      expect(month).toHaveLength(30);
      expect(total(month)).toBe(3);
      expect(longer).toHaveLength(45);
      expect(total(longer)).toBe(4);
      expect(
        await queries.listEnrollmentSeries({ days: 1 }, { ...scope, item: null }),
      ).toHaveLength(1);
    });

    it("counts for one item the grants to it and to a bundle that holds it, whatever their status", async () => {
      const trend = await queries.listEnrollmentSeries(
        { days: 3, contentId: items.trend },
        itemScope(items.trend),
      );
      const course = await queries.listEnrollmentSeries(
        { days: 3, contentId: items.course },
        itemScope(items.course),
      );

      expect(trend.map((point) => point.count)).toEqual([1, 0, 2]);
      expect(course.map((point) => point.count)).toEqual([0, 0, 0]);
      await pool.query(
        "delete from bundle_items where org_id = $1 and bundle_id = $2 and content_id = $3",
        [org, bundles.trend, items.trend],
      );
      try {
        const direct = await queries.listEnrollmentSeries(
          { days: 3, contentId: items.trend },
          itemScope(items.trend),
        );
        expect(direct.map((point) => point.count)).toEqual([1, 0, 1]);
      } finally {
        await pool.query(
          "insert into bundle_items (org_id, bundle_id, content_id) values ($1, $2, $3)",
          [org, bundles.trend, items.trend],
        );
      }
    });

    it("answers not found for an item the organization does not have, or of a type the caller may not read the people of", async () => {
      const missing = genId("course");
      await expect(
        queries.listEnrollmentSeries({ days: 7, contentId: missing }, itemScope(missing)),
      ).rejects.toBeInstanceOf(NotFoundError);
      await expect(
        queries.listEnrollmentSeries(
          { days: 7, contentId: items.download },
          itemScope(items.download),
        ),
      ).rejects.toBeInstanceOf(NotFoundError);
      expect(
        await queries.listEnrollmentSeries(
          { days: 7, contentId: items.event },
          { ...scope, item: { id: items.event, types: ["event"] } },
        ),
      ).toHaveLength(7);
    });

    it("reads one organization only", async () => {
      const theirs = await queries.listEnrollmentSeries(
        { days: 2 },
        { orgId: elsewhere, viewerId: "ou_viewer", communities: nobody, item: null },
      );

      expect(theirs.map((point) => point.count)).toEqual([0, 1]);
    });
  });
});
