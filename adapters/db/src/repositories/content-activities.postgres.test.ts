import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import { ConflictError, NotFoundError } from "@headless-lms/core/shared/errors";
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

  it("renumbers the module's activities after one is deleted", async () => {
    const module = await service.createModule(course, "Week 3", owner());
    const a = await service.createActivity(module.id, { settings: { title: "A" } }, owner());
    const b = await service.createActivity(module.id, { settings: { title: "B" } }, owner());
    const c = await service.createActivity(module.id, { settings: { title: "C" } }, owner());

    await service.deleteActivity(b.id, owner());

    const { rows } = await pool.query<{ id: string; seq: number }>(
      "select id, seq from activities where org_id = $1 and module_id = $2 order by seq",
      [org, module.id],
    );
    expect(rows).toEqual([
      { id: a.id, seq: 0 },
      { id: c.id, seq: 1 },
    ]);
  });

  it("moves an activity between modules keeping both gap-free, its comments and progress", async () => {
    const from = await service.createModule(course, "From", owner());
    const to = await service.createModule(course, "To", owner());
    const a = await service.createActivity(from.id, { settings: { title: "A" } }, owner());
    const b = await service.createActivity(from.id, { settings: { title: "B" } }, owner());
    const c = await service.createActivity(from.id, { settings: { title: "C" } }, owner());
    const x = await service.createActivity(to.id, { settings: { title: "X" } }, owner());
    const y = await service.createActivity(to.id, { settings: { title: "Y" } }, owner());
    await pool.query(
      "insert into comments (org_id, id, activity_id, org_user_id, body) values ($1, $2, $3, $4, 'Nice')",
      [org, genId("comment"), b.id, sarah],
    );
    await pool.query(
      "insert into progress_records (org_id, id, org_user_id, target_type, target_id) values ($1, $2, $3, 'activity', $4)",
      [org, genId("progress"), sarah, b.id],
    );
    const order = async (moduleId: string) =>
      (
        await pool.query<{ id: string; seq: number }>(
          "select id, seq from activities where org_id = $1 and module_id = $2 order by seq",
          [org, moduleId],
        )
      ).rows;

    const moved = await service.moveActivity(b.id, { moduleId: to.id, position: 1 }, owner());
    expect(moved).toMatchObject({ id: b.id, moduleId: to.id, courseId: course });
    expect(await order(from.id)).toEqual([
      { id: a.id, seq: 0 },
      { id: c.id, seq: 1 },
    ]);
    expect(await order(to.id)).toEqual([
      { id: x.id, seq: 0 },
      { id: b.id, seq: 1 },
      { id: y.id, seq: 2 },
    ]);
    expect(await settingsOf(b.id)).toEqual({ title: "B" });
    const comments = await pool.query(
      "select 1 from comments where org_id = $1 and activity_id = $2",
      [org, b.id],
    );
    const progress = await pool.query(
      "select 1 from progress_records where org_id = $1 and target_id = $2",
      [org, b.id],
    );
    expect(comments.rowCount).toBe(1);
    expect(progress.rowCount).toBe(1);

    await service.moveActivity(a.id, { moduleId: to.id, position: 99 }, owner());
    expect((await order(to.id)).map((r) => r.id)).toEqual([x.id, b.id, y.id, a.id]);
    await service.moveActivity(c.id, { moduleId: to.id, position: 0 }, owner());
    expect(await order(from.id)).toEqual([]);
    expect(await order(to.id)).toEqual([
      { id: c.id, seq: 0 },
      { id: x.id, seq: 1 },
      { id: b.id, seq: 2 },
      { id: y.id, seq: 3 },
      { id: a.id, seq: 4 },
    ]);

    await service.moveActivity(a.id, { moduleId: to.id, position: 1 }, owner());
    expect((await order(to.id)).map((r) => [r.id, r.seq])).toEqual([
      [c.id, 0],
      [a.id, 1],
      [x.id, 2],
      [b.id, 3],
      [y.id, 4],
    ]);

    await service.moveActivity(y.id, { moduleId: from.id, position: 0 }, owner());
    expect(await order(from.id)).toEqual([{ id: y.id, seq: 0 }]);
    expect((await order(to.id)).map((r) => r.seq)).toEqual([0, 1, 2, 3]);
  });

  it("refuses a module of another course and leaves the order alone", async () => {
    const other = genId("course");
    await pool.query("insert into content_items (org_id, id, type) values ($1, $2, 'course')", [
      org,
      other,
    ]);
    await pool.query(
      "insert into courses (org_id, id, title, slug, status) values ($1, $2, 'Glazing', $2, 'draft')",
      [org, other],
    );
    const here = await service.createModule(course, "Here", owner());
    const there = await service.createModule(other, "There", owner());
    const one = await service.createActivity(here.id, { settings: { title: "One" } }, owner());

    await expect(
      service.moveActivity(one.id, { moduleId: there.id, position: 0 }, owner()),
    ).rejects.toThrow(ConflictError);
    const { rows } = await pool.query(
      "select module_id, course_id from activities where org_id = $1 and id = $2",
      [org, one.id],
    );
    expect(rows).toEqual([{ module_id: here.id, course_id: course }]);
  });
});
