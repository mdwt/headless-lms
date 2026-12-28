import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import { AssetsServiceImpl } from "@headless-lms/core/assets";
import type { ObjectStorage } from "@headless-lms/core/shared/ports";
import { runMigrations } from "../migrate.js";
import { DrizzleUnitOfWork } from "../unit-of-work.js";
import { DrizzleAssetsRepository } from "./assets.js";
import { DrizzleContentRepository } from "./content.js";
import { DrizzleDiscussionRepository } from "./discussion.js";
import { DrizzleIdentityRepository } from "./identity.js";
import { DrizzleOutboxAppender } from "./outbox.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("files in use, read by the context that holds each reference", () => {
  let pool: pg.Pool;
  let assets: DrizzleAssetsRepository;
  let content: DrizzleContentRepository;
  let discussion: DrizzleDiscussionRepository;
  let identity: DrizzleIdentityRepository;
  let uow: DrizzleUnitOfWork<{ assets: DrizzleAssetsRepository; outbox: DrizzleOutboxAppender }>;
  const org = genId("organization");
  const otherOrg = genId("organization");
  const sarah = genId("orgUser");
  const sarahUser = genId("user");
  const course = genId("course");
  const download = genId("download");
  const event = genId("event");
  const community = genId("community");
  const space = genId("space");
  const activity = genId("activity");
  const chat = genId("chat");
  const message = genId("message");
  const old = new Date("2026-11-01T09:00:00.000Z");
  const recent = new Date("2026-11-20T11:30:00.000Z");
  const cutoff = new Date("2026-11-10T00:00:00.000Z");
  const file = {
    courseThumb: genId("asset"),
    activityFile: genId("asset"),
    downloadFile: genId("asset"),
    eventFile: genId("asset"),
    eventThumb: genId("asset"),
    communityThumb: genId("asset"),
    spaceCover: genId("asset"),
    spaceBackground: genId("asset"),
    spaceIcon: genId("asset"),
    postCover: genId("asset"),
    bodyImage: genId("asset"),
    attachment: genId("asset"),
    photo: genId("asset"),
    unused: genId("asset"),
    library: genId("asset"),
    fresh: genId("asset"),
  };
  const otherOrgPhoto = genId("asset");

  async function insertAsset(
    orgId: string,
    id: string,
    source: "member" | "library",
    createdAt: Date,
  ) {
    await pool.query(
      `insert into assets (org_id, id, key, kind, filename, content_type, status, uploaded_by, source, created_at)
       values ($1, $2, $2, 'image', 'me.png', 'image/png', 'ready', 'orm_x', $3, $4)`,
      [orgId, id, source, createdAt],
    );
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url, max: 3 });
    const db = drizzle(pool);
    assets = new DrizzleAssetsRepository(db);
    content = new DrizzleContentRepository(db);
    discussion = new DrizzleDiscussionRepository(db);
    identity = new DrizzleIdentityRepository(db);
    uow = new DrizzleUnitOfWork(db, (tx) => ({
      assets: new DrizzleAssetsRepository(tx),
      outbox: new DrizzleOutboxAppender(tx),
    }));
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2), ($3, $4)", [
      owner,
      `${owner}@test`,
      sarahUser,
      `${sarahUser}@test`,
    ]);
    for (const [id, name] of [
      [org, "Clay Works"],
      [otherOrg, "Glass House"],
    ] as const) {
      await pool.query(
        "insert into organizations (id, name, slug, created_by) values ($1, $2, $1, $3)",
        [id, name, owner],
      );
    }
    await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
      org,
      sarah,
      sarahUser,
    ]);
    for (const id of Object.values(file)) {
      const source = id === file.library ? "library" : "member";
      await insertAsset(org, id, source, id === file.fresh ? recent : old);
    }
    await insertAsset(otherOrg, otherOrgPhoto, "member", old);

    for (const [id, type] of [
      [course, "course"],
      [download, "download"],
      [event, "event"],
      [community, "community"],
    ] as const) {
      await pool.query("insert into content_items (org_id, id, type) values ($1, $2, $3)", [
        org,
        id,
        type,
      ]);
    }
    await pool.query(
      "insert into courses (org_id, id, title, slug, thumbnail_asset_id) values ($1, $2, 'Wheel', $2, $3)",
      [org, course, file.courseThumb],
    );
    const module = genId("module");
    await pool.query(
      "insert into modules (org_id, id, course_id, title, seq) values ($1, $2, $3, 'Basics', 1)",
      [org, module, course],
    );
    await pool.query(
      "insert into activities (org_id, id, module_id, course_id, seq, settings) values ($1, $2, $3, $4, 1, '{}')",
      [org, activity, module, course],
    );
    await pool.query(
      "insert into activity_assets (org_id, id, activity_id, asset_id) values ($1, $2, $3, $4)",
      [org, genId("asset"), activity, file.activityFile],
    );
    await pool.query(
      "insert into downloads (org_id, id, title, slug) values ($1, $2, 'Glazes', $2)",
      [org, download],
    );
    await pool.query(
      "insert into download_assets (org_id, id, download_id, asset_id) values ($1, $2, $3, $4)",
      [org, genId("asset"), download, file.downloadFile],
    );
    await pool.query(
      `insert into events (org_id, id, title, thumbnail_asset_id, starts_at, ends_at, time_zone)
       values ($1, $2, 'Open studio', $3, $4, $5, 'UTC')`,
      [org, event, file.eventThumb, recent, new Date(recent.getTime() + 3_600_000)],
    );
    await pool.query(
      "insert into event_assets (org_id, id, event_id, asset_id) values ($1, $2, $3, $4)",
      [org, genId("asset"), event, file.eventFile],
    );
    await pool.query(
      "insert into communities (org_id, id, title, slug, thumbnail_asset_id) values ($1, $2, 'Potters', $2, $3)",
      [org, community, file.communityThumb],
    );
    await pool.query(
      `insert into spaces (org_id, id, community_id, name, seq, cover_asset_id, background_asset_id, icon_asset_id)
       values ($1, $2, $3, 'General', 1, $4, $5, $6)`,
      [org, space, community, file.spaceCover, file.spaceBackground, file.spaceIcon],
    );
    await pool.query(
      `insert into posts (org_id, id, community_id, space_id, org_user_id, title, body, cover_asset_id)
       values ($1, $2, $3, $4, $5, 'Kiln day', 'Saturday', $6)`,
      [org, genId("post"), community, space, sarah, file.postCover],
    );
    await pool.query(
      `insert into posts (org_id, id, community_id, space_id, org_user_id, title, body, status)
       values ($1, $2, $3, $4, $5, 'Glazes', $6, 'pending')`,
      [
        org,
        genId("post"),
        community,
        space,
        sarah,
        `Before firing ![kiln](asset:${file.bodyImage}) and not ${file.unused}_draft`,
      ],
    );
    await pool.query(
      "insert into chats (org_id, id, community_id, kind) values ($1, $2, $3, 'group')",
      [org, chat, community],
    );
    await pool.query(
      "insert into messages (org_id, id, community_id, chat_id, org_user_id, body) values ($1, $2, $3, $4, $5, 'hi')",
      [org, message, community, chat, sarah],
    );
    await pool.query(
      "insert into message_attachments (org_id, community_id, message_id, asset_id) values ($1, $2, $3, $4)",
      [org, community, message, file.attachment],
    );
    await pool.query(
      "insert into user_profiles (user_id, image_asset_org_id, image_asset_id) values ($1, $2, $3)",
      [sarahUser, org, file.photo],
    );
    const otherUser = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [
      otherUser,
      `${otherUser}@test`,
    ]);
    await pool.query(
      "insert into user_profiles (user_id, image_asset_org_id, image_asset_id) values ($1, $2, $3)",
      [otherUser, otherOrg, otherOrgPhoto],
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  const all = () => Object.values(file);

  it("lists the org's member uploads older than the cutoff, oldest first, from the assets table alone", async () => {
    const listed = (await assets.listMemberUploadsBefore(org, cutoff)).map((a) => a.id);
    expect(new Set(listed)).toEqual(
      new Set(all().filter((id) => id !== file.library && id !== file.fresh)),
    );
    expect(listed).not.toContain(otherOrgPhoto);
  });

  it("content names the files its items, lessons, downloads, events and spaces use", async () => {
    expect(new Set(await content.assetsInUse(org, all()))).toEqual(
      new Set([
        file.courseThumb,
        file.activityFile,
        file.downloadFile,
        file.eventFile,
        file.eventThumb,
        file.communityThumb,
        file.spaceCover,
        file.spaceBackground,
        file.spaceIcon,
      ]),
    );
    expect(await content.assetsInUse(otherOrg, all())).toEqual([]);
  });

  it("discussion names post covers, the files post bodies show and message attachments", async () => {
    expect(new Set(await discussion.assetsInUse(org, all()))).toEqual(
      new Set([file.postCover, file.bodyImage, file.attachment]),
    );
    expect(await discussion.assetsInUse(otherOrg, all())).toEqual([]);
  });

  it("discussion lets go of a message's files, unless the message was ever flagged", async () => {
    const held = genId("message");
    const spare = genId("asset");
    const inUse = () => discussion.assetsInUse(org, [spare]);
    await insertAsset(org, spare, "member", recent);
    await pool.query(
      "insert into messages (org_id, id, community_id, chat_id, org_user_id, body) values ($1, $2, $3, $4, $5, '')",
      [org, held, community, chat, sarah],
    );
    await discussion.attachToMessage(org, community, held, [spare]);
    const flag = genId("messageFlag");
    await pool.query(
      `insert into message_flags
         (org_id, id, community_id, message_id, org_user_id, reason, resolved_at, resolved_by, resolution)
       values ($1, $2, $3, $4, $5, 'spam', now(), $5, 'dismissed')`,
      [org, flag, community, held, sarah],
    );
    await discussion.detachUnlessFlagged(org, held);
    expect(await inUse()).toEqual([spare]);
    await expect(assets.delete(org, spare)).rejects.toThrow("This file is still in use");

    await pool.query("delete from message_flags where org_id = $1 and id = $2", [org, flag]);
    await discussion.detachUnlessFlagged(org, held);
    expect(await inUse()).toEqual([]);
    expect(await discussion.assetsInUse(org, [file.attachment])).toEqual([file.attachment]);
    expect(await assets.delete(org, spare)).toMatchObject({ id: spare });
  });

  it("identity names profile photos of the org only", async () => {
    expect(await identity.assetsInUse(org, [...all(), otherOrgPhoto])).toEqual([file.photo]);
    expect(await identity.assetsInUse(otherOrg, [...all(), otherOrgPhoto])).toEqual([
      otherOrgPhoto,
    ]);
  });

  it("content reports each use of a file with the item's id and title", async () => {
    await pool.query(
      "insert into download_assets (org_id, id, download_id, asset_id, seq) values ($1, $2, $3, $4, 1)",
      [org, genId("asset"), download, file.courseThumb],
    );
    await pool.query("update activities set settings = $3 where org_id = $1 and id = $2", [
      org,
      activity,
      JSON.stringify({ title: "Week 1" }),
    ]);
    expect(await content.assetUses(org, file.courseThumb)).toEqual([
      { kind: "thumbnail", item: { type: "course", id: course, title: "Wheel", parentId: null } },
      { kind: "file", item: { type: "download", id: download, title: "Glazes", parentId: null } },
    ]);
    expect(await content.assetUses(org, file.activityFile)).toEqual([
      { kind: "file", item: { type: "activity", id: activity, title: "Week 1", parentId: course } },
    ]);
    expect(await content.assetUses(org, file.eventFile)).toEqual([
      { kind: "file", item: { type: "event", id: event, title: "Open studio", parentId: null } },
    ]);
    expect(await content.assetUses(org, file.communityThumb)).toEqual([
      {
        kind: "thumbnail",
        item: { type: "community", id: community, title: "Potters", parentId: null },
      },
    ]);
    const spaceItem = { type: "space", id: space, title: "General", parentId: community };
    expect(await content.assetUses(org, file.spaceBackground)).toEqual([
      { kind: "background", item: spaceItem },
    ]);
    expect(await content.assetUses(org, file.spaceIcon)).toEqual([
      { kind: "icon", item: spaceItem },
    ]);
    expect(await content.assetUses(org, file.unused)).toEqual([]);
    expect(await content.assetUses(otherOrg, file.courseThumb)).toEqual([]);
  });

  it("the sweep removes only the old member upload nothing uses", async () => {
    const storage: ObjectStorage = {
      uploadExpirySeconds: 300,
      presignUpload: vi.fn(),
      presignDownload: vi.fn(async () => "https://storage/download"),
      stat: vi.fn(async () => null),
      readStart: vi.fn(async () => new Uint8Array()),
      list: vi.fn(async () => []),
      copy: vi.fn(async () => {}),
      publish: vi.fn(async () => {}),
      publicUrl: (key: string) => `https://cdn.test/${key}`,
      remove: vi.fn(async () => {}),
    };
    const svc = new AssetsServiceImpl({
      storage,
      repo: assets,
      uow,
      content: () => content,
      usage: () => [content, discussion, identity],
      uses: () => content,
      scheduler: { at: async () => {} },
      memberImageMaxBytes: 1000,
      memberFileMaxBytes: 4000,
      hosts: [
        {
          id: "storage",
          createUpload: vi.fn(),
          uploaded: vi.fn(),
          status: vi.fn(),
          playback: vi.fn(),
          remove: vi.fn(),
        },
      ],
      activeHost: "storage",
    });

    expect(await svc.removeUnattached(org, new Date("2026-11-20T12:00:00.000Z"))).toBe(1);
    const left = await pool.query<{ id: string }>("select id from assets where org_id = $1", [org]);
    expect(new Set(left.rows.map((row) => row.id))).toEqual(
      new Set(all().filter((id) => id !== file.unused)),
    );
    expect(storage.remove).toHaveBeenCalledWith(file.unused);
  });
});
