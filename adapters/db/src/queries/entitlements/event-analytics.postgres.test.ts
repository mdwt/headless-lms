import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { createFileUrls } from "@headless-lms/core/assets";
import { orgRoleSet } from "@headless-lms/core/organizations";
import { eventAnalyticsSchema } from "@headless-lms/core/schemas";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import { genId } from "@headless-lms/core/shared/id";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import { runMigrations } from "../../migrate.js";
import { DrizzleEntitlementsQueries } from "../entitlements.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("event analytics on Postgres", () => {
  let pool: pg.Pool;
  let queries: DrizzleEntitlementsQueries;
  const org = genId("organization");
  const elsewhere = genId("organization");
  const scope: QueryScope = { orgId: org, viewerId: "ou_viewer" };
  const people = {
    james: genId("orgUser"),
    emma: genId("orgUser"),
    tom: genId("orgUser"),
    lucy: genId("orgUser"),
    ben: genId("orgUser"),
    olivia: genId("orgUser"),
    ruby: genId("orgUser"),
    isla: genId("orgUser"),
  };
  const outsider = genId("orgUser");
  const events = { night: genId("event"), quiet: genId("event"), theirs: genId("event") };
  const course = genId("course");
  const pass = genId("bundle");
  const STARTS = "2026-05-10T18:00:00Z";

  async function person(orgId: string, orgUserId: string): Promise<void> {
    const userId = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [userId, `${userId}@test`]);
    await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
      orgId,
      orgUserId,
      userId,
    ]);
  }

  async function event(orgId: string, id: string): Promise<void> {
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'event')", [
      orgId,
      id,
    ]);
    await pool.query(
      `insert into events (org_id, id, title, status, starts_at, ends_at, time_zone)
       values ($1, $2, 'Studio night', 'published', $3, $3::timestamptz + interval '2 hours', 'UTC')`,
      [orgId, id, STARTS],
    );
  }

  async function grant(
    orgUserId: string,
    target: { contentId?: string; bundleId?: string },
    source: string,
    grantedAt: string,
    state: "active" | "expired" | "revoked" = "active",
    orgId = org,
  ): Promise<void> {
    await pool.query(
      `insert into entitlements (org_id, id, org_user_id, content_id, bundle_id, status, source, granted_at, expires_at, revoked_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        orgId,
        genId("entitlement"),
        orgUserId,
        target.contentId ?? null,
        target.bundleId ?? null,
        state === "revoked" ? "revoked" : "active",
        source,
        grantedAt,
        state === "expired" ? "2020-01-01T00:00:00Z" : null,
        state === "revoked" ? "2026-05-05T00:00:00Z" : null,
      ],
    );
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    queries = new DrizzleEntitlementsQueries(drizzle(pool), {
      roles: orgRoleSet(),
      fileUrls: createFileUrls((key) => `https://cdn.test/${key}`),
    });
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    for (const id of [org, elsewhere]) {
      await pool.query(
        "insert into organizations (id, name, slug, created_by) values ($1, $1, $1, $2)",
        [id, owner],
      );
    }
    for (const id of Object.values(people)) {
      await person(org, id);
    }
    await person(elsewhere, outsider);
    await event(org, events.night);
    await event(org, events.quiet);
    await event(elsewhere, events.theirs);
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'course')", [
      org,
      course,
    ]);
    await pool.query("insert into courses (org_id, id, title, slug) values ($1, $2, 'Wheel', $2)", [
      org,
      course,
    ]);
    await pool.query("insert into bundles (org_id, id, name) values ($1, $2, 'Studio Pass')", [
      org,
      pass,
    ]);
    await pool.query(
      "insert into bundle_items (org_id, bundle_id, content_id) values ($1, $2, $3)",
      [org, pass, events.night],
    );

    await grant(people.james, { contentId: events.night }, "self", "2026-05-01T09:00:00Z");
    await grant(people.james, { bundleId: pass }, "manual", "2026-04-20T09:00:00Z");
    await grant(people.emma, { contentId: events.night }, "manual", "2026-05-02T09:00:00Z");
    await grant(people.tom, { contentId: events.night }, "automation", "2026-05-02T23:30:00Z");
    await grant(people.olivia, { contentId: events.night }, "checkout", "2026-05-03T09:00:00Z");
    await grant(people.lucy, { bundleId: pass }, "manual", "2026-04-21T09:00:00Z");
    await grant(people.ben, { contentId: events.night }, "self", "2026-05-01T08:00:00Z", "revoked");
    await grant(
      people.ruby,
      { contentId: events.night },
      "self",
      "2026-05-04T09:00:00Z",
      "expired",
    );
    await grant(people.isla, { contentId: events.night }, "manual", "2026-05-11T09:00:00Z");
    await grant(people.ben, { contentId: course }, "manual", "2026-05-01T09:00:00Z", "revoked");
    await grant(
      outsider,
      { contentId: events.theirs },
      "self",
      "2026-05-01T09:00:00Z",
      "active",
      elsewhere,
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("counts the attendees by source, the revoked grants and the grants made before the start, as the schema says", async () => {
    const analytics = await queries.getEventAnalytics(events.night, scope);

    expect(eventAnalyticsSchema.parse(analytics)).toEqual(analytics);
    expect(analytics).toEqual({
      eventId: events.night,
      attendees: 6,
      bySource: { self: 1, manual: 3, automation: 1, bundle: 1 },
      revoked: 1,
      grantsOverTime: [
        { date: "2026-05-01", count: 1 },
        { date: "2026-05-02", count: 2 },
        { date: "2026-05-03", count: 1 },
      ],
    });
    expect(analytics).not.toHaveProperty("capacity");
  });

  it("counts the attendees the attendee list shows, each with the same source", async () => {
    const analytics = await queries.getEventAnalytics(events.night, scope);
    const list = await queries.listEventAttendees(events.night, { page: 1, pageSize: 50 }, scope);
    const bySource = { self: 0, manual: 0, automation: 0, bundle: 0 };
    for (const row of list.rows) {
      bySource[row.source] += 1;
    }

    expect(analytics.attendees).toBe(list.total);
    expect(analytics.bySource).toEqual(bySource);
  });

  it("answers an event nobody attends with zeros", async () => {
    expect(await queries.getEventAnalytics(events.quiet, scope)).toEqual({
      eventId: events.quiet,
      attendees: 0,
      bySource: { self: 0, manual: 0, automation: 0, bundle: 0 },
      revoked: 0,
      grantsOverTime: [],
    });
  });

  it("answers not found for an event the organization does not have", async () => {
    for (const id of [genId("event"), events.theirs, course]) {
      await expect(queries.getEventAnalytics(id, scope)).rejects.toBeInstanceOf(NotFoundError);
    }
  });

  it("reads one organization only", async () => {
    expect(
      await queries.getEventAnalytics(events.theirs, { orgId: elsewhere, viewerId: outsider }),
    ).toEqual({
      eventId: events.theirs,
      attendees: 1,
      bySource: { self: 1, manual: 0, automation: 0, bundle: 0 },
      revoked: 0,
      grantsOverTime: [{ date: "2026-05-01", count: 1 }],
    });
  });
});
