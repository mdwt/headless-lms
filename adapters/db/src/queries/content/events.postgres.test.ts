import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { createFileUrls, fakeAssetLinks } from "@headless-lms/core/assets";
import type { ReadScope } from "@headless-lms/core/content";
import { orgRoleSet } from "@headless-lms/core/organizations";
import {
  eventCalendarEntrySchema,
  eventDetailSchema,
  eventListItemSchema,
} from "@headless-lms/core/schemas";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import { genId } from "@headless-lms/core/shared/id";
import { createCapturingLogger, noopLogger } from "@headless-lms/core/shared/logger";
import type { EventListItem, EventsQuery } from "@headless-lms/core/types";
import { runMigrations } from "../../migrate.js";
import { DrizzleContentQueries } from "../content.js";
import { categoryLists, linksWithBrokenHosts } from "../testing.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("event queries on Postgres", () => {
  let pool: pg.Pool;
  let queries: DrizzleContentQueries;
  const org = genId("organization");
  const elsewhere = genId("organization");
  const run = genId("user").slice(-8).toLowerCase();
  const domain = `https://community-${run}.test`;
  const people = {
    sarah: genId("orgUser"),
    james: genId("orgUser"),
    emma: genId("orgUser"),
    oliver: genId("orgUser"),
    liam: genId("orgUser"),
  };
  const events = {
    talk: genId("contentEvent"),
    workshop: genId("contentEvent"),
    draft: genId("contentEvent"),
    canceled: genId("contentEvent"),
    past: genId("contentEvent"),
    quiet: genId("contentEvent"),
  };
  const foreign = genId("contentEvent");
  const files = {
    cover: genId("asset"),
    draftCover: genId("asset"),
    slides: genId("asset"),
    notes: genId("asset"),
    pending: genId("asset"),
    photo: genId("asset"),
  };
  const fileUrls = createFileUrls((key) => `https://cdn.test/${key}`);
  const signed = (key: string, saveAs?: string) =>
    `https://signed.test/${key}${saveAs === undefined ? "" : `?as=${saveAs}`}`;
  const links = fakeAssetLinks({
    sign: async (key, saveAs) => signed(key, saveAs),
    videoDownload: async ({ id, host, key }, saveAs) =>
      host === "storage" ? `https://saved.test/${id}/${key}?as=${saveAs}` : null,
  });
  const venue = {
    venue: { name: "Town Hall", address: null },
    online: { url: "https://meet.test/abc", details: "Passcode 4821" },
  };
  const recording = { url: "https://video.test/replay", details: null };

  const reader: ReadScope = {
    orgId: org,
    viewerId: people.sarah,
    reads: { org: true, content: [] },
  };
  const member = (viewerId: string, content: string[] = []): ReadScope => ({
    orgId: org,
    viewerId,
    reads: { org: false, content },
  });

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
    return userId;
  }

  async function asset(id: string, filename: string, status: "ready" | "pending" = "ready") {
    await pool.query(
      `insert into assets (org_id, id, key, kind, filename, content_type, size, status, uploaded_by)
       values ($1, $2, $3, 'document', $4, 'application/pdf', 2048, $5, $6)`,
      [org, id, `files/${id}`, filename, status, people.sarah],
    );
  }

  async function event(
    orgId: string,
    id: string,
    input: {
      title: string;
      status: "draft" | "published" | "canceled";
      startsAt: string;
      endsAt: string;
      settings?: Record<string, unknown>;
      thumbnail?: string;
      recording?: boolean;
    },
  ) {
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'event')", [
      orgId,
      id,
    ]);
    await pool.query(
      `insert into events (org_id, id, title, description, status, starts_at, ends_at, time_zone,
         location, recording, thumbnail_asset_id)
       values ($1, $2, $3, 'About it', $4, $5, $6, 'Europe/London', $7, $8, $9)`,
      [
        orgId,
        id,
        input.title,
        input.status,
        input.startsAt,
        input.endsAt,
        JSON.stringify(venue),
        input.recording ? JSON.stringify(recording) : null,
        input.thumbnail ?? null,
      ],
    );
    if (input.settings) {
      await pool.query(
        "insert into settings (org_id, namespace, scope_id, value) values ($1, 'content', $2, $3)",
        [orgId, id, JSON.stringify(input.settings)],
      );
    }
  }

  async function grant(
    orgUserId: string,
    target: { contentId?: string; bundleId?: string },
    grantedAt: string,
    options: { status?: "active" | "revoked"; expiresAt?: string; source?: string } = {},
  ) {
    await pool.query(
      `insert into entitlements
         (org_id, id, org_user_id, content_id, bundle_id, status, source, granted_at, expires_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        org,
        genId("entitlement"),
        orgUserId,
        target.contentId ?? null,
        target.bundleId ?? null,
        options.status ?? "active",
        options.source ?? "manual",
        grantedAt,
        options.expiresAt ?? null,
      ],
    );
  }

  async function list(scope: ReadScope, query: Partial<EventsQuery> = {}) {
    return queries.listEvents({ page: 1, pageSize: 20, ...query }, scope);
  }

  const titles = (rows: EventListItem[]) => rows.map((row) => row.title);

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    queries = new DrizzleContentQueries(drizzle(pool), {
      roles: orgRoleSet(),
      fileUrls,
      links,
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
    await pool.query(
      `insert into apps (org_id, id, name, slug, domain, courses, community)
       values ($1, $2, 'Community', 'community', $3, false, true)`,
      [org, genId("app"), domain],
    );

    await person(org, people.sarah, ["Sarah", "Lee"]);
    const james = await person(org, people.james, ["James", "Park"]);
    await person(org, people.emma, ["Emma", "Stone"]);
    await person(org, people.oliver, ["Oliver", "Reed"]);
    await person(org, people.liam, ["Liam", "Cole"]);
    const outsider = genId("orgUser");
    await person(elsewhere, outsider, ["Zoe", "Lee"]);

    await asset(files.cover, "cover.png");
    await asset(files.draftCover, "draft.png");
    await asset(files.slides, "slides.pdf");
    await asset(files.notes, "notes.pdf");
    await asset(files.pending, "pending.pdf", "pending");
    await asset(files.photo, "james.png");
    await pool.query(
      "insert into user_profiles (user_id, display_name, image_asset_org_id, image_asset_id) values ($1, 'Jim', $2, $3)",
      [james, org, files.photo],
    );

    await event(org, events.talk, {
      title: "Conversation practice",
      status: "published",
      startsAt: "2099-05-12T16:00:00Z",
      endsAt: "2099-05-12T17:00:00Z",
      settings: { capacity: 3 },
      thumbnail: files.cover,
      recording: true,
    });
    await event(org, events.workshop, {
      title: "Grammar workshop",
      status: "published",
      startsAt: "2099-06-01T09:00:00Z",
      endsAt: "2099-06-01T11:00:00Z",
      settings: { type: "private", notifications: false },
    });
    await event(org, events.draft, {
      title: "Autumn meetup",
      status: "draft",
      startsAt: "2099-09-01T09:00:00Z",
      endsAt: "2099-09-01T11:00:00Z",
      thumbnail: files.draftCover,
    });
    await event(org, events.canceled, {
      title: "book club",
      status: "canceled",
      startsAt: "2099-07-01T09:00:00Z",
      endsAt: "2099-07-01T10:00:00Z",
    });
    await event(org, events.past, {
      title: "Welcome call",
      status: "published",
      startsAt: "2020-01-10T09:00:00Z",
      endsAt: "2020-01-10T10:00:00Z",
      recording: true,
    });
    await event(org, events.quiet, {
      title: "Office hours",
      status: "published",
      startsAt: "2020-02-10T09:00:00Z",
      endsAt: "2020-02-10T10:00:00Z",
      settings: { replay: false },
      recording: true,
    });
    await event(elsewhere, foreign, {
      title: "Glass blowing",
      status: "published",
      startsAt: "2099-05-12T16:00:00Z",
      endsAt: "2099-05-12T17:00:00Z",
    });

    const bundle = genId("bundle");
    await pool.query("insert into bundles (org_id, id, name) values ($1, $2, 'Starter pack')", [
      org,
      bundle,
    ]);
    await pool.query(
      "insert into bundle_items (org_id, bundle_id, content_id) values ($1, $2, $3)",
      [org, bundle, events.talk],
    );

    await grant(people.james, { contentId: events.talk }, "2026-01-02T09:00:00Z", {
      source: "self",
    });
    await grant(people.emma, { bundleId: bundle }, "2026-01-03T09:00:00Z");
    await grant(people.oliver, { contentId: events.talk }, "2026-01-01T09:00:00Z", {
      status: "revoked",
    });
    await grant(people.liam, { contentId: events.talk }, "2026-01-01T09:00:00Z", {
      expiresAt: "2026-02-01T09:00:00Z",
    });
    await grant(people.james, { contentId: events.workshop }, "2026-01-04T09:00:00Z");
    await grant(people.emma, { contentId: events.canceled }, "2026-01-05T09:00:00Z");
    await grant(people.emma, { contentId: events.draft }, "2026-01-05T09:00:00Z");
    await grant(people.james, { contentId: events.past }, "2019-12-01T09:00:00Z");
    await grant(people.james, { contentId: events.quiet }, "2019-12-01T09:00:00Z");

    const attach = async (assetId: string, seq: number, displayName: string | null) =>
      pool.query(
        "insert into event_assets (org_id, id, event_id, asset_id, seq, display_name) values ($1, $2, $3, $4, $5, $6)",
        [org, genId("eventAsset"), events.talk, assetId, seq, displayName],
      );
    await attach(files.notes, 1, null);
    await attach(files.slides, 0, "Slides");
    await attach(files.pending, 2, null);
  });

  afterAll(async () => {
    await pool?.end();
  });

  describe("listEvents", () => {
    it("lists every event of the organization to a holder of events:read on the org, by start", async () => {
      const page = await list(reader);

      expect(page.total).toBe(6);
      expect(titles(page.rows)).toEqual([
        "Welcome call",
        "Office hours",
        "Conversation practice",
        "Grammar workshop",
        "book club",
        "Autumn meetup",
      ]);
      for (const row of page.rows) {
        expect(eventListItemSchema.parse(row)).toEqual(row);
      }
    });

    it("returns the whole event with its counts, faces and settings to a reader", async () => {
      const page = await list(reader, { search: "conversation" });

      expect(page.rows).toEqual([
        {
          orgId: org,
          id: events.talk,
          type: "event",
          title: "Conversation practice",
          description: "About it",
          thumbnailAssetId: files.cover,
          thumbnailUrl: fileUrls.publicImage(org, events.talk, files.cover),
          status: "published",
          startsAt: new Date("2099-05-12T16:00:00Z"),
          endsAt: new Date("2099-05-12T17:00:00Z"),
          timeZone: "Europe/London",
          location: venue,
          recording,
          settings: { type: "public", capacity: 3, notifications: true, replay: true },
          createdAt: expect.any(Date),
          updatedAt: expect.any(Date),
          attendeeCount: 2,
          placesLeft: 1,
          attendees: [
            {
              orgUserId: people.james,
              name: "Jim",
              avatarUrl: fileUrls.publicImage(org, people.james, files.photo),
            },
            { orgUserId: people.emma, name: "Emma Stone", avatarUrl: null },
          ],
          attending: false,
        },
      ]);
    });

    it("shows a member published public events with their location, recording and every setting", async () => {
      const page = await list(member(people.oliver));

      expect(titles(page.rows)).toEqual(["Welcome call", "Office hours", "Conversation practice"]);
      expect(page.total).toBe(3);
      for (const row of page.rows) {
        expect(row).toMatchObject({ location: venue, recording, attending: false });
        expect(row.settings.notifications).toBe(true);
        expect(eventListItemSchema.parse(row)).toEqual(row);
      }
    });

    it("adds the published and canceled events a member attends, directly or through a bundle", async () => {
      expect(titles((await list(member(people.james))).rows)).toEqual([
        "Welcome call",
        "Office hours",
        "Conversation practice",
        "Grammar workshop",
      ]);
      const emma = await list(member(people.emma));
      expect(titles(emma.rows)).toEqual([
        "Welcome call",
        "Office hours",
        "Conversation practice",
        "book club",
      ]);
      expect(emma.rows.find((row) => row.id === events.talk)).toMatchObject({
        attending: true,
        location: venue,
      });
    });

    it("does not count a revoked or an expired grant as attending", async () => {
      for (const viewer of [people.oliver, people.liam]) {
        const page = await list(member(viewer), { search: "conversation" });
        expect(page.rows[0]).toMatchObject({ attending: false, location: venue, attendeeCount: 2 });
      }
    });

    it("gives every caller who sees an event its recording, before the end and with replay off too", async () => {
      const page = await list(member(people.james));
      const recordings = Object.fromEntries(page.rows.map((row) => [row.title, row.recording]));

      expect(recordings).toEqual({
        "Welcome call": recording,
        "Office hours": recording,
        "Conversation practice": recording,
        "Grammar workshop": null,
      });
      expect(page.rows.find((row) => row.id === events.workshop)?.settings).toEqual({
        type: "private",
        capacity: null,
        notifications: false,
        replay: true,
      });
    });

    it("shows a draft only to a holder of events:read on it", async () => {
      const page = await list(member(people.liam, [events.draft]));

      expect(titles(page.rows)).toContain("Autumn meetup");
      const draft = page.rows.find((row) => row.id === events.draft);
      expect(draft).toMatchObject({
        status: "draft",
        location: venue,
        thumbnailUrl: signed(`files/${files.draftCover}`),
      });
      expect(draft?.settings.notifications).toBe(true);
      expect(page.rows.find((row) => row.id === events.talk)?.settings.notifications).toBe(true);
      expect(titles((await list(member(people.emma))).rows)).not.toContain("Autumn meetup");
      expect(
        titles((await list(member(people.liam, [events.draft]), { permitted: true })).rows),
      ).toEqual(["Autumn meetup"]);
      expect(
        titles((await list(member(people.liam, [events.draft]), { permitted: false })).rows),
      ).not.toContain("Autumn meetup");
    });

    it("filters by search, status, range, when and attending", async () => {
      expect(titles((await list(reader, { search: "CALL" })).rows)).toEqual(["Welcome call"]);
      expect(titles((await list(reader, { status: ["canceled"] })).rows)).toEqual(["book club"]);
      expect((await list(reader, { status: ["canceled", "published", "draft"] })).total).toBe(
        (await list(reader)).total,
      );
      expect((await list(reader, { when: ["upcoming", "past"] })).total).toBe(
        (await list(reader)).total,
      );
      expect(titles((await list(member(people.oliver), { status: ["draft"] })).rows)).toEqual([]);
      expect(
        titles(
          (
            await list(reader, {
              from: new Date("2099-05-12T16:30:00Z"),
              to: new Date("2099-06-01T09:30:00Z"),
            })
          ).rows,
        ),
      ).toEqual(["Conversation practice", "Grammar workshop"]);
      expect(titles((await list(reader, { when: ["past"] })).rows)).toEqual([
        "Welcome call",
        "Office hours",
      ]);
      expect(titles((await list(reader, { when: ["upcoming"] })).rows)).toEqual([
        "Conversation practice",
        "Grammar workshop",
        "book club",
        "Autumn meetup",
      ]);
      expect(titles((await list(member(people.emma), { attending: true })).rows)).toEqual([
        "Conversation practice",
        "book club",
      ]);
      expect(titles((await list(member(people.emma), { attending: false })).rows)).toEqual([
        "Welcome call",
        "Office hours",
      ]);
    });

    it("sorts by start or title in either direction and pages with the total", async () => {
      expect(titles((await list(reader, { sort: "title" })).rows)).toEqual([
        "Autumn meetup",
        "book club",
        "Conversation practice",
        "Grammar workshop",
        "Office hours",
        "Welcome call",
      ]);
      expect(titles((await list(reader, { sort: "-title" })).rows)[0]).toBe("Welcome call");
      expect(titles((await list(reader, { sort: "-startsAt" })).rows)[0]).toBe("Autumn meetup");

      const second = await list(reader, { page: 2, pageSize: 4 });
      expect(second).toMatchObject({ total: 6, page: 2, pageSize: 4 });
      expect(titles(second.rows)).toEqual(["book club", "Autumn meetup"]);
      const beyond = await list(reader, { page: 5, pageSize: 4 });
      expect(beyond).toMatchObject({ total: 6, rows: [] });
    });

    it("reads one organization only", async () => {
      const other = await list({ ...reader, orgId: elsewhere });

      expect(titles(other.rows)).toEqual(["Glass blowing"]);
      expect((await list(reader)).rows.map((row) => row.id)).not.toContain(foreign);
    });
  });

  describe("getEvent", () => {
    it("returns the event with its ready files in order, each with a signed link under its name", async () => {
      const event = await queries.getEvent(events.talk, reader);

      expect(eventDetailSchema.parse(event)).toEqual(event);
      expect(event.files.map((file) => [file.assetId, file.displayName, file.url])).toEqual([
        [files.slides, "Slides", signed(`files/${files.slides}`, "Slides")],
        [files.notes, null, signed(`files/${files.notes}`, "notes.pdf")],
      ]);
      expect(event.files[0]).toMatchObject({
        orgId: org,
        eventId: events.talk,
        seq: 0,
        filename: "slides.pdf",
        contentType: "application/pdf",
        size: 2048,
      });
      expect(event).toMatchObject({ attendeeCount: 2, placesLeft: 1, attending: false });
    });

    async function withVideo(
      host: string,
      displayName: string | null,
      read: (videoId: string) => Promise<void>,
    ): Promise<void> {
      const video = genId("asset");
      await pool.query(
        `insert into assets (org_id, id, key, kind, filename, content_type, size, status, uploaded_by, host)
         values ($1, $2, $3, 'video', 'replay.mp4', 'video/mp4', 5000, 'ready', $4, $5)`,
        [org, video, `files/${video}`, people.sarah, host],
      );
      await pool.query(
        "insert into event_assets (org_id, id, event_id, asset_id, seq, display_name) values ($1, $2, $3, $4, 0, $5)",
        [org, genId("eventAsset"), events.quiet, video, displayName],
      );
      try {
        await read(video);
      } finally {
        await pool.query("delete from event_assets where org_id = $1 and asset_id = $2", [
          org,
          video,
        ]);
      }
    }

    it("a video file's link comes from videoDownload", async () => {
      await withVideo("storage", null, async (video) => {
        const event = await queries.getEvent(events.quiet, reader);

        expect(event.files.map((file) => file.url)).toEqual([
          `https://saved.test/${video}/files/${video}?as=replay.mp4`,
        ]);
        expect(eventDetailSchema.parse(event)).toEqual(event);
      });
    });

    it("a video's display name without an extension gains the one of its filename", async () => {
      await withVideo("storage", "Watch again", async (video) => {
        const event = await queries.getEvent(events.quiet, reader);

        expect(event.files.map((file) => file.url)).toEqual([
          `https://saved.test/${video}/files/${video}?as=Watch again.mp4`,
        ]);
      });
    });

    it.each([
      ["is not wired", "unwired"],
      ["throws when it signs", "throwing"],
      ["hands out no file", "cloudflare"],
    ])("a video whose host %s is left out of the files and logged once", async (_case, host) => {
      const { logger, entries } = createCapturingLogger();
      const reads = new DrizzleContentQueries(drizzle(pool), {
        roles: orgRoleSet(),
        fileUrls,
        links: linksWithBrokenHosts(logger),
        categoryLists,
        logger,
      });
      await pool.query(
        "insert into event_assets (org_id, id, event_id, asset_id, seq) values ($1, $2, $3, $4, 1)",
        [org, genId("eventAsset"), events.quiet, files.notes],
      );
      try {
        await withVideo(host, null, async (video) => {
          const event = await reads.getEvent(events.quiet, reader);

          expect(event.files.map((file) => file.assetId)).toEqual([files.notes]);
          expect(eventDetailSchema.parse(event)).toEqual(event);
          expect(entries).toEqual([
            {
              level: "error",
              msg: expect.any(String),
              meta: expect.objectContaining({ assetId: video, host }),
            },
          ]);
        });
      } finally {
        await pool.query("delete from event_assets where org_id = $1 and event_id = $2", [
          org,
          events.quiet,
        ]);
      }
    });

    it("gives the files and the location to an attendee and to a member who only sees it", async () => {
      const attendee = await queries.getEvent(events.talk, member(people.james));
      const visitor = await queries.getEvent(events.talk, member(people.oliver));

      expect(attendee.files).toHaveLength(2);
      expect(attendee).toMatchObject({ attending: true, location: venue });
      expect(visitor).toMatchObject({ attending: false, location: venue });
      expect(visitor.files).toEqual(attendee.files);
      expect(eventDetailSchema.parse(visitor)).toEqual(visitor);
    });

    it("is not found for an event the caller does not see, another org's event and an unknown id", async () => {
      await expect(queries.getEvent(events.draft, member(people.emma))).rejects.toThrow(
        NotFoundError,
      );
      await expect(queries.getEvent(events.workshop, member(people.oliver))).rejects.toThrow(
        NotFoundError,
      );
      await expect(queries.getEvent(events.canceled, member(people.oliver))).rejects.toThrow(
        NotFoundError,
      );
      await expect(queries.getEvent(foreign, reader)).rejects.toThrow(NotFoundError);
      await expect(queries.getEvent("evn_missing", reader)).rejects.toThrow(NotFoundError);
      expect((await queries.getEvent(events.canceled, member(people.emma))).status).toBe(
        "canceled",
      );
    });
  });

  describe("getEventCalendarEntry", () => {
    it("returns what the calendar file shows, with the domain of the app that serves events", async () => {
      const entry = await queries.getEventCalendarEntry(events.talk, member(people.james));

      expect(eventCalendarEntrySchema.parse(entry)).toEqual(entry);
      expect(entry).toEqual({
        id: events.talk,
        title: "Conversation practice",
        status: "published",
        startsAt: new Date("2099-05-12T16:00:00Z"),
        endsAt: new Date("2099-05-12T17:00:00Z"),
        location: venue,
        appDomain: domain,
      });
    });

    it("gives the location to every caller who sees the event and is not found for a hidden event", async () => {
      const entry = await queries.getEventCalendarEntry(events.talk, member(people.oliver));

      expect(entry.location).toEqual(venue);
      await expect(
        queries.getEventCalendarEntry(events.draft, member(people.oliver)),
      ).rejects.toThrow(NotFoundError);
      const other = await queries.getEventCalendarEntry(foreign, { ...reader, orgId: elsewhere });
      expect(other.appDomain).toBeNull();
    });
  });
});
