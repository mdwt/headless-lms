import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import { ContentService } from "@headless-lms/core/content";
import { actorWith } from "@headless-lms/core/organizations";
import { runMigrations } from "../migrate.js";
import { DrizzleUnitOfWork } from "../unit-of-work.js";
import { DrizzleContentRepository } from "./content.js";
import { DrizzleOutboxAppender } from "./outbox.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("activities and modules keyed by their own id", () => {
  let pool: pg.Pool;
  let service: ContentService;
  const org = genId("organization");
  const sarah = genId("orgUser");
  const course = genId("course");
  const owner = () => actorWith({ owner: true, orgId: org, id: sarah });

  async function settingsOf(activityId: string): Promise<unknown> {
    const { rows } = await pool.query<{ settings: unknown }>(
      "select settings from activities where org_id = $1 and id = $2",
      [org, activityId],
    );
    return rows[0]?.settings;
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url, max: 3 });
    const db = drizzle(pool);
    service = new ContentService({
      repo: new DrizzleContentRepository(db),
      uow: new DrizzleUnitOfWork(db, (tx) => ({
        content: new DrizzleContentRepository(tx),
        outbox: new DrizzleOutboxAppender(tx),
      })),
      libraryAssets: { libraryAssetsFor: async () => [] },
      files: {
        readyFiles: async () => ({}),
        syncPublicImages: async () => {},
      },
      scheduler: { at: async () => {}, cancel: async () => {} },
      postTopics: () => ({ topicsInUse: async () => [] }),
    });
    const user = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@test`]);
    await pool.query(
      "insert into organizations (id, name, slug, created_by) values ($1, 'Clay Works', $1, $2)",
      [org, user],
    );
    await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
      org,
      sarah,
      user,
    ]);
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'course')", [
      org,
      course,
    ]);
    await pool.query(
      "insert into courses (org_id, id, title, slug, status) values ($1, $2, 'Wheel throwing', $2, 'draft')",
      [org, course],
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("sets only the settings keys an update sends and keeps the rest", async () => {
    const module = await service.createModule(course, "Week 1", owner());
    const created = await service.createActivity(
      module.id,
      { settings: { title: "Centering", content: { blocks: 3 }, published: false } },
      owner(),
    );

    const published = await service.updateActivity(
      created.id,
      { settings: { published: true } },
      owner(),
    );
    await service.updateActivity(created.id, { settings: { title: "Centering clay" } }, owner());
    await service.updateActivity(created.id, {}, owner());

    expect(published.courseId).toBe(course);
    expect(await settingsOf(created.id)).toEqual({
      title: "Centering clay",
      content: { blocks: 3 },
      published: true,
    });
  });

  it("renames, reorders and deletes by the module and activity ids alone", async () => {
    const module = await service.createModule(course, "Week 2", owner());
    const first = await service.createActivity(module.id, { settings: { title: "A" } }, owner());
    const second = await service.createActivity(module.id, { settings: null }, owner());

    expect(await service.updateModule(module.id, "Week two", owner())).toMatchObject({
      id: module.id,
      courseId: course,
      title: "Week two",
    });
    expect(
      (await service.reorderActivities(module.id, [second.id, first.id], owner())).courseId,
    ).toBe(course);
    await service.updateActivity(second.id, { settings: { title: "B" } }, owner());
    expect(await settingsOf(second.id)).toEqual({ title: "B" });
    expect((await service.deleteActivity(first.id, owner())).moduleId).toBe(module.id);
    expect((await service.deleteModule(module.id, owner())).courseId).toBe(course);
    await expect(service.updateActivity(second.id, {}, owner())).rejects.toThrow(NotFoundError);
    await expect(service.updateModule(module.id, "Gone", owner())).rejects.toThrow(NotFoundError);
  });
});
