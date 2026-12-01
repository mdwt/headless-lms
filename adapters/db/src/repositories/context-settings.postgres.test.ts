import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import { ConflictError } from "@headless-lms/core/shared/errors";
import { ContentService, type PostTopicReader } from "@headless-lms/core/content";
import { actorWith } from "@headless-lms/core/organizations";
import { createFileUrls } from "@headless-lms/core/assets";
import { runMigrations } from "../migrate.js";
import { DrizzleUnitOfWork } from "../unit-of-work.js";
import { DrizzleContentRepository } from "./content.js";
import { DrizzleDiscussionRepository } from "./discussion.js";
import { DrizzleOrganizationsRepository } from "./organizations.js";
import { DrizzleOutboxAppender } from "./outbox.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("settings and topics kept by the context that owns them", () => {
  let pool: pg.Pool;
  let content: DrizzleContentRepository;
  let organizations: DrizzleOrganizationsRepository;
  let discussion: DrizzleDiscussionRepository;
  let service: ContentService;
  let serviceWith: (postTopics: PostTopicReader, db?: NodePgDatabase) => ContentService;
  const org = genId("organization");
  const sarah = genId("orgUser");
  const course = genId("course");
  const community = genId("community");
  const space = genId("space");
  const usedTopic = genId("topic");
  const freeTopic = genId("topic");

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url, max: 3 });
    const db = drizzle(pool);
    content = new DrizzleContentRepository(db);
    organizations = new DrizzleOrganizationsRepository(db);
    discussion = new DrizzleDiscussionRepository(db);
    serviceWith = (postTopics, on = db) =>
      new ContentService({
        repo: new DrizzleContentRepository(on),
        uow: new DrizzleUnitOfWork(on, (tx) => ({
          content: new DrizzleContentRepository(tx),
          outbox: new DrizzleOutboxAppender(tx),
        })),
        libraryAssets: { libraryAssetsFor: async () => [] },
        files: {
          readyFiles: async () => ({}),
          fileLinks: async () => ({}),
          syncPublicImages: async () => {},
        },
        fileUrls: createFileUrls((key) => `https://cdn.test/${key}`),
        scheduler: { at: async () => {}, cancel: async () => {} },
        postTopics: () => postTopics,
      });
    service = serviceWith(discussion);
    const owner = genId("user");
    const user = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2), ($3, $4)", [
      owner,
      `${owner}@test`,
      user,
      `${user}@test`,
    ]);
    await pool.query(
      "insert into organizations (id, name, slug, created_by) values ($1, 'Clay Works', $1, $2)",
      [org, owner],
    );
    await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
      org,
      sarah,
      user,
    ]);
    for (const [id, type] of [
      [course, "course"],
      [community, "community"],
    ] as const) {
      await pool.query("insert into content_items (org_id, id, type) values ($1, $2, $3)", [
        org,
        id,
        type,
      ]);
    }
    await pool.query("insert into courses (org_id, id, title, slug) values ($1, $2, 'Wheel', $2)", [
      org,
      course,
    ]);
    await pool.query(
      "insert into communities (org_id, id, title, slug) values ($1, $2, 'Potters', $2)",
      [org, community],
    );
    await pool.query(
      "insert into spaces (org_id, id, community_id, name, seq) values ($1, $2, $3, 'General', 1)",
      [org, space, community],
    );
    await pool.query(
      "insert into space_topics (org_id, id, space_id, name, seq) values ($1, $2, $4, 'Wins', 0), ($1, $3, $4, 'Help', 1)",
      [org, usedTopic, freeTopic, space],
    );
    await pool.query(
      `insert into posts (org_id, id, community_id, space_id, org_user_id, topic_id, title, body)
       values ($1, $2, $3, $4, $5, $6, 'Kiln day', 'Saturday')`,
      [org, genId("post"), community, space, sarah, usedTopic],
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("keeps the org's settings and content's settings apart under the same scope", async () => {
    await organizations.patchSettings(org, org, { notificationCategories: ["org"] });
    await content.patchSettings(org, org, { notificationCategories: ["content"] });

    expect(await organizations.findSettings(org, org)).toEqual({ notificationCategories: ["org"] });
    expect(await content.findSettings(org, org)).toEqual({ notificationCategories: ["content"] });
    const rows = await pool.query<{ namespace: string }>(
      "select namespace from settings where org_id = $1 and scope_id = $1 order by namespace",
      [org],
    );
    expect(rows.rows.map((row) => row.namespace)).toEqual(["content", "organizations"]);
  });

  it("merges a patch into the org's settings key by key and stores an explicit null", async () => {
    const scope = genId("organization");
    await organizations.patchSettings(org, scope, { a: { b: 1, c: 2 }, list: [1, 2] });
    expect(await organizations.patchSettings(org, scope, { a: { c: 3 }, list: [9] })).toEqual({
      a: { b: 1, c: 3 },
      list: [9],
    });
    expect(await organizations.patchSettings(org, scope, { list: null })).toEqual({
      a: { b: 1, c: 3 },
      list: null,
    });
    expect(await organizations.findSettings(org, genId("organization"))).toBeNull();
  });

  it("gives discussion a course's comment settings from content", async () => {
    await content.patchCourseSettings(org, course, {
      comments: { enabled: true, threaded: false, requireReview: true, reactions: true },
    });
    expect(await service.getCourseSettings(org, course)).toEqual({
      transcriptDownloads: false,
      comments: { enabled: true, threaded: false, requireReview: true, reactions: true },
    });
    expect(await service.getCourseSettings(org, genId("course"))).toBeNull();
  });

  it("refuses to remove a topic a post uses, asking discussion, and removes one no post uses", async () => {
    const owner = actorWith({ owner: true, orgId: org, id: sarah });
    await expect(
      service.setSpaceTopics(
        community,
        space,
        { topics: [{ id: freeTopic, name: "Help" }] },
        owner,
      ),
    ).rejects.toThrow(ConflictError);
    expect(await discussion.topicsInUse(org, space, [usedTopic, freeTopic])).toEqual([usedTopic]);

    await service.setSpaceTopics(
      community,
      space,
      { topics: [{ id: usedTopic, name: "Wins" }] },
      owner,
    );
    const stored = await content.findSpace(org, space);
    expect(stored?.topics.map((topic) => topic.id)).toEqual([usedTopic]);
  });

  it("refuses through the posts foreign key when a post takes the topic after discussion was asked", async () => {
    const raceSpace = genId("space");
    const raceTopic = genId("topic");
    await pool.query(
      "insert into spaces (org_id, id, community_id, name, seq) values ($1, $2, $3, 'Race', 2)",
      [org, raceSpace, community],
    );
    await pool.query(
      "insert into space_topics (org_id, id, space_id, name, seq) values ($1, $2, $3, 'Late', 0)",
      [org, raceTopic, raceSpace],
    );
    const late = serviceWith({
      topicsInUse: async (orgId, spaceId, topicIds) => {
        const used = await discussion.topicsInUse(orgId, spaceId, topicIds);
        await pool.query(
          `insert into posts (org_id, id, community_id, space_id, org_user_id, topic_id, title, body)
           values ($1, $2, $3, $4, $5, $6, 'Just in', 'Now')`,
          [org, genId("post"), community, raceSpace, sarah, raceTopic],
        );
        return used;
      },
    });
    const owner = actorWith({ owner: true, orgId: org, id: sarah });

    await expect(late.setSpaceTopics(community, raceSpace, { topics: [] }, owner)).rejects.toThrow(
      new ConflictError("A topic used by a post cannot be removed"),
    );
    const left = await pool.query<{ id: string }>(
      "select id from space_topics where org_id = $1 and space_id = $2",
      [org, raceSpace],
    );
    expect(left.rows.map((row) => row.id)).toEqual([raceTopic]);
  });

  it("sets topics on a pool of one connection: discussion is not asked while the transaction holds it", async () => {
    const single = new pg.Pool({ connectionString: url, max: 1 });
    try {
      const onOne = drizzle(single);
      const oneService = serviceWith(new DrizzleDiscussionRepository(onOne), onOne);
      const lonelySpace = genId("space");
      const lonelyTopic = genId("topic");
      await pool.query(
        "insert into spaces (org_id, id, community_id, name, seq) values ($1, $2, $3, 'Lonely', 3)",
        [org, lonelySpace, community],
      );
      await pool.query(
        "insert into space_topics (org_id, id, space_id, name, seq) values ($1, $2, $3, 'Gone', 0)",
        [org, lonelyTopic, lonelySpace],
      );
      const owner = actorWith({ owner: true, orgId: org, id: sarah });

      await oneService.setSpaceTopics(
        community,
        lonelySpace,
        { topics: [{ name: "Kept" }] },
        owner,
      );

      const stored = await content.findSpace(org, lonelySpace);
      expect(stored?.topics.map((topic) => topic.name)).toEqual(["Kept"]);
    } finally {
      await single.end();
    }
  }, 10_000);
});
