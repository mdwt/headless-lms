import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import { runMigrations } from "../migrate.js";
import { DrizzleContentRepository } from "./content.js";
import { DrizzleAdminRepository } from "./admin.js";
import { DrizzleMemberRepository } from "./member.js";
import { DrizzleEntitlementsRepository } from "./entitlements.js";
import type { AttendeesPageQuery } from "@headless-lms/core/entitlements";

const url = process.env.TEST_DATABASE_URL;
const DAY = 86_400_000;

describe.skipIf(!url)("event reports on Postgres", () => {
  let pool: pg.Pool;
  let db: NodePgDatabase;
  let content: DrizzleContentRepository;
  let member: DrizzleMemberRepository;
  let admin: DrizzleAdminRepository;
  let grants: DrizzleEntitlementsRepository;
  const attendees = (query: Partial<AttendeesPageQuery>, eventId = upcoming) =>
    grants.eventAttendees(org, eventId, {
      page: 1,
      pageSize: 20,
      searchBy: "admin",
      sort: { field: "grantedAt", direction: "asc" },
      ...query,
    });
  const org = genId("organization");
  const people = {
    james: genId("orgUser"),
    emma: genId("orgUser"),
    tom: genId("orgUser"),
    lucy: genId("orgUser"),
    ben: genId("orgUser"),
    olivia: genId("orgUser"),
  };
  const now = new Date();
  let upcoming: string;
  let hidden: string;
  let past: string;
  let canceled: string;
  let draft: string;

  async function event(
    title: string,
    startsIn: number,
    status: "draft" | "published" | "canceled",
    type: "public" | "private" = "public",
  ): Promise<string> {
    const created = await content.createEvent(org, {
      title,
      startsAt: new Date(now.getTime() + startsIn),
      endsAt: new Date(now.getTime() + startsIn + 3_600_000),
      timeZone: "Europe/London",
    });
    if (status !== "draft") {
      await content.updateEvent(org, created.id, { status });
    }
    if (type === "private") {
      await content.patchEventSettings(org, created.id, { type });
    }
    return created.id;
  }

  async function grant(
    orgUserId: string,
    target: { contentId?: string; bundleId?: string },
    source: string,
    grantedAt: string,
    status: "active" | "revoked" = "active",
  ): Promise<void> {
    await pool.query(
      `insert into entitlements (org_id, id, org_user_id, content_id, bundle_id, status, source, granted_at, revoked_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, case when $6 = 'revoked' then now() end)`,
      [
        org,
        genId("entitlement"),
        orgUserId,
        target.contentId ?? null,
        target.bundleId ?? null,
        status,
        source,
        grantedAt,
      ],
    );
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    db = drizzle(pool);
    content = new DrizzleContentRepository(db);
    member = new DrizzleMemberRepository(db);
    admin = new DrizzleAdminRepository(db);
    grants = new DrizzleEntitlementsRepository(db);
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    await pool.query(
      "insert into organizations (id, name, slug, owner_id) values ($1, 'Spanish in 90 Days', $1, $2)",
      [org, owner],
    );
    for (const [name, orgUserId] of Object.entries(people)) {
      const user = genId("user");
      await pool.query("insert into users (id, email, first_name) values ($1, $2, $3)", [
        user,
        `${user}@test`,
        name === "lucy" ? null : name[0]!.toUpperCase() + name.slice(1),
      ]);
      await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
        org,
        orgUserId,
        user,
      ]);
    }
    upcoming = await event("Conversation practice", 3 * DAY, "published");
    hidden = await event("Hot seat with Emma", 2 * DAY, "published", "private");
    past = await event("Last week's call", -7 * DAY, "published");
    canceled = await event("Canceled call", 4 * DAY, "canceled");
    draft = await event("Draft call", 5 * DAY, "draft");

    await grant(people.james, { contentId: upcoming }, "self", "2026-05-01T09:00:00Z");
    await grant(people.emma, { contentId: upcoming }, "manual", "2026-05-02T09:00:00Z");
    await grant(people.tom, { contentId: upcoming }, "automation", "2026-05-02T10:00:00Z");
    await grant(people.olivia, { contentId: upcoming }, "checkout", "2026-05-03T09:00:00Z");
    await grant(people.ben, { contentId: upcoming }, "self", "2026-05-01T08:00:00Z", "revoked");
    const bundle = genId("bundle");
    await pool.query(
      "insert into bundles (org_id, id, name) values ($1, $2, 'Spring cohort pass')",
      [org, bundle],
    );
    await pool.query(
      "insert into bundle_items (org_id, bundle_id, content_id) values ($1, $2, $3)",
      [org, bundle, upcoming],
    );
    await grant(people.lucy, { bundleId: bundle }, "manual", "2026-04-20T09:00:00Z");
    await grant(people.james, { bundleId: bundle }, "manual", "2026-04-21T09:00:00Z");
    await grant(people.emma, { contentId: hidden }, "manual", "2026-05-02T09:00:00Z");
    await grant(people.emma, { contentId: canceled }, "manual", "2026-05-02T09:00:00Z");
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("lists each attendee once by grant date, a direct grant before the bundle", async () => {
    const page = (await attendees({}))!;
    expect(page.total).toBe(5);
    expect(
      page.rows.map((row) => [row.orgUserId, row.source, row.grantedAt.toISOString()]),
    ).toEqual([
      [people.lucy, "bundle", "2026-04-20T09:00:00.000Z"],
      [people.james, "self", "2026-05-01T09:00:00.000Z"],
      [people.emma, "manual", "2026-05-02T09:00:00.000Z"],
      [people.tom, "automation", "2026-05-02T10:00:00.000Z"],
      [people.olivia, "manual", "2026-05-03T09:00:00.000Z"],
    ]);
    const second = (await attendees({ page: 2, pageSize: 2 }))!;
    expect(second.rows.map((row) => row.orgUserId)).toEqual([people.emma, people.tom]);
    expect(second.total).toBe(5);
    const beyond = await attendees({ page: 9, pageSize: 2 });
    expect(beyond).toMatchObject({ rows: [], total: 5 });
    await expect(attendees({}, genId("event"))).resolves.toBeNull();
  });

  it("orders the admin attendee list newest first and by name, people with no name last, and searches names and emails", async () => {
    const newest = (await attendees({
      pageSize: 2,
      sort: { field: "grantedAt", direction: "desc" },
    }))!;
    expect(newest.rows.map((row) => row.orgUserId)).toEqual([people.olivia, people.tom]);
    const named = (await attendees({ sort: { field: "name", direction: "asc" } }))!;
    expect(named.rows.map((row) => row.orgUserId)).toEqual([
      people.emma,
      people.james,
      people.olivia,
      people.tom,
      people.lucy,
    ]);
    const reversed = (await attendees({ sort: { field: "name", direction: "desc" } }))!;
    expect(reversed.rows.map((row) => row.orgUserId)).toEqual([
      people.tom,
      people.olivia,
      people.james,
      people.emma,
      people.lucy,
    ]);
    const searched = (await attendees({ search: "TOM" }))!;
    expect(searched.rows.map((row) => row.orgUserId)).toEqual([people.tom]);
    expect(searched.rows[0]?.profile).toMatchObject({ firstName: "Tom", status: "active" });
    const byEmail = (await attendees({ search: "@TEST" }))!;
    expect(byEmail.total).toBe(5);
    const beyond = await attendees({ page: 9, pageSize: 1, search: "@test" });
    expect(beyond).toMatchObject({ rows: [], total: 5 });
  });

  it("reads the first attendees and the count of several events in one query", async () => {
    const faces = await member.eventFaces(org, [upcoming, hidden, draft], 2);
    expect(faces[upcoming]).toEqual({
      total: 5,
      rows: [{ orgUserId: people.lucy }, { orgUserId: people.james }],
    });
    expect(faces[hidden]).toEqual({
      total: 1,
      rows: [{ orgUserId: people.emma }],
    });
    expect(faces[draft]).toEqual({ total: 0, rows: [] });
    await expect(member.eventFaces(org, [], 10)).resolves.toEqual({});
  });

  it("finds the caller's direct, current grants among events, never a bundle place", async () => {
    await expect(member.directEventGrants(org, people.james, [upcoming, hidden])).resolves.toEqual([
      upcoming,
    ]);
    await expect(member.directEventGrants(org, people.lucy, [upcoming])).resolves.toEqual([]);
    await expect(member.directEventGrants(org, people.ben, [upcoming])).resolves.toEqual([]);
  });

  it("reads several events and their files by id", async () => {
    const found = await content.findEventsByIds(org, [upcoming, past, "evn_missing"]);
    expect(found.map((event) => event.id).sort()).toEqual([upcoming, past].sort());
    await expect(content.listEventAssetsFor(org, [upcoming, past])).resolves.toEqual([]);
  });

  it("counts the attendees by source, the revoked grants and the direct grants before the start", async () => {
    const event = await content.findEventById(org, upcoming);
    await expect(admin.eventAnalytics(org, upcoming, event!.startsAt)).resolves.toEqual({
      attendees: 5,
      bySource: { self: 1, manual: 2, automation: 1, bundle: 1 },
      revoked: 1,
      grantsOverTime: [
        { date: "2026-05-01", count: 1 },
        { date: "2026-05-02", count: 2 },
        { date: "2026-05-03", count: 1 },
      ],
    });
    const early = await admin.eventAnalytics(org, upcoming, new Date("2026-05-02T09:30:00Z"));
    expect(early.grantsOverTime).toEqual([
      { date: "2026-05-01", count: 1 },
      { date: "2026-05-02", count: 1 },
    ]);
  });

  const page = { page: 1, pageSize: 20 };
  const reader = (orgUserId: string, readIds: string[] = [], readAll = false) => ({
    orgUserId,
    readAll,
    readIds,
  });

  it("lists a member the upcoming published public events and the ones they attend, soonest first", async () => {
    const forBen = await member.events(org, page, reader(people.ben), now);
    expect(forBen.rows).toEqual([upcoming]);
    const forEmma = await member.events(org, page, reader(people.emma), now);
    expect(forEmma).toMatchObject({ rows: [hidden, upcoming, canceled], total: 3 });
    const going = await member.events(org, { ...page, attending: true }, reader(people.emma), now);
    expect(going.rows).toEqual([hidden, upcoming, canceled]);
    const bensGoing = await member.events(
      org,
      { ...page, attending: true },
      reader(people.ben),
      now,
    );
    expect(bensGoing.rows).toEqual([]);
  });

  it("lists the ended events latest first, and every published or canceled one to a reader", async () => {
    const ended = await member.events(org, { ...page, when: "past" }, reader(people.ben), now);
    expect(ended.rows).toEqual([past]);
    const all = await member.events(org, page, reader(people.ben, [], true), now);
    expect(all.rows).toEqual([hidden, upcoming, canceled]);
    expect(all.rows).not.toContain(draft);
    const one = await member.events(org, page, reader(people.ben, [hidden]), now);
    expect(one.rows).toEqual([hidden, upcoming]);
  });

  it("searches a member's events by title and sorts them by title or start", async () => {
    const all = reader(people.ben, [], true);
    const calls = await member.events(org, { ...page, search: "CALL" }, all, now);
    expect(calls).toMatchObject({ rows: [canceled], total: 1 });
    const byTitle = await member.events(org, { ...page, sort: "title" }, all, now);
    expect(byTitle.rows).toEqual([canceled, upcoming, hidden]);
    const byTitleDesc = await member.events(org, { ...page, sort: "-title" }, all, now);
    expect(byTitleDesc.rows).toEqual([hidden, upcoming, canceled]);
    const latestFirst = await member.events(org, { ...page, sort: "-startsAt" }, all, now);
    expect(latestFirst.rows).toEqual([canceled, upcoming, hidden]);
    const none = await member.events(org, { ...page, search: "100%" }, all, now);
    expect(none).toMatchObject({ rows: [], total: 0 });
  });

  it("orders the member attendee list by the name shown and searches only that name", async () => {
    const named = (await attendees({
      searchBy: "shownName",
      sort: { field: "shownName", direction: "desc" },
    }))!;
    expect(named.rows.map((row) => row.orgUserId)).toEqual([
      people.tom,
      people.olivia,
      people.james,
      people.emma,
      people.lucy,
    ]);
    await expect(attendees({ search: "@test", searchBy: "shownName" })).resolves.toMatchObject({
      total: 0,
    });
    await expect(attendees({ search: "oliv", searchBy: "shownName" })).resolves.toMatchObject({
      total: 1,
    });
  });

  it("counts the published events that have not ended in the org overview", async () => {
    await expect(admin.overview(org)).resolves.toMatchObject({ upcomingEvents: 2 });
  });
});
