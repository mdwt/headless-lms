import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import type { ProgressMedia, ProgressRecord } from "@headless-lms/core/progress";
import { runMigrations } from "../migrate.js";
import { DrizzleProgressRepository } from "./progress.js";

const url = process.env.TEST_DATABASE_URL;

describe("DrizzleProgressRepository", () => {
  it("selects the columns of a record, not media, when it answers with a record", async () => {
    const statements: string[] = [];
    const client = {
      async query(config: { text: string }) {
        statements.push(config.text);
        return { rows: [], rowCount: 0 };
      },
    };
    const repo = new DrizzleProgressRepository(drizzle({ client: client as never }));
    const now = new Date();

    await repo.findById("org1", "prg_1");
    await repo.findById("org1", "prg_1", { forUpdate: true });
    await repo.findByTarget("org1", { orgUserId: "ou_1", targetType: "activity", targetId: "a1" });
    await repo.findByTargets("org1", "ou_1", ["a1"]);
    await repo.findByTargets("org1", "ou_1", ["a1"], { forUpdate: true });
    await repo.update("org1", "prg_1", { position: null });
    await repo.insert("org1", {
      id: "prg_1",
      orgId: "org1",
      orgUserId: "ou_1",
      targetType: "activity",
      targetId: "a1",
      startedAt: now,
      position: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    });

    const answered = statements.map((text) =>
      text.startsWith("select") ? text.split(" from ")[0]! : text.split(" returning ")[1]!,
    );
    expect(answered).toHaveLength(7);
    for (const columns of answered) {
      expect(columns).toContain('"position"');
      expect(columns).not.toContain('"media"');
    }
  });
});

describe.skipIf(!url)("DrizzleProgressRepository on Postgres", () => {
  let pool: pg.Pool;
  let db: NodePgDatabase;
  let repo: DrizzleProgressRepository;
  const org = genId("organization");
  const oliver = genId("orgUser");
  const media: ProgressMedia = {
    ast_1: {
      highestWatched: 60.25,
      emittedWatched: 45.5,
      flushDueAt: "2026-07-23T10:01:00.000Z",
      finished: false,
    },
    ast_2: { emittedWatched: 780, flushDueAt: null, finished: true },
  };

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    db = drizzle(pool);
    repo = new DrizzleProgressRepository(db);
    const owner = genId("user");
    const user = genId("user");
    for (const id of [owner, user]) {
      await pool.query("insert into users (id, email) values ($1, $2)", [id, `${id}@test`]);
    }
    await pool.query(
      "insert into organizations (id, name, slug, created_by) values ($1, 'Spanish in 90 Days', $1, $2)",
      [org, owner],
    );
    await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
      org,
      oliver,
      user,
    ]);
  });

  afterAll(async () => {
    await pool?.end();
  });

  async function started(): Promise<ProgressRecord> {
    const now = new Date();
    const record = await repo.insert(org, {
      id: genId("progress"),
      orgId: org,
      orgUserId: oliver,
      targetType: "activity",
      targetId: genId("activity"),
      startedAt: now,
      position: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    });
    return record!;
  }

  it("saveMedia and readMedia round-trip, and a record without media reads empty", async () => {
    const record = await started();
    const other = await started();
    expect(await repo.readMedia(org, record.id)).toEqual({});
    await repo.saveMedia(org, record.id, media);
    expect(await repo.readMedia(org, record.id)).toEqual(media);
    expect(await repo.readMedia(org, other.id)).toEqual({});
    expect(await repo.readMedia(org, "prg_gone")).toEqual({});
    await repo.saveMedia("org_other", record.id, {});
    expect(await repo.readMedia(org, record.id)).toEqual(media);
    expect(await repo.readMedia("org_other", record.id)).toEqual({});
  });

  it("no record a read returns carries media", async () => {
    const record = await started();
    await repo.saveMedia(org, record.id, media);
    const target = {
      orgUserId: oliver,
      targetType: record.targetType,
      targetId: record.targetId,
    };
    const returned = [
      await repo.findByTarget(org, target),
      ...(await repo.findByTargets(org, oliver, [record.targetId])),
      await repo.findById(org, record.id),
      await repo.findById(org, record.id, { forUpdate: true }),
      await repo.update(org, record.id, { position: { self: { page: 3 } } }),
    ];
    expect(returned.map((row) => row?.id)).toEqual(Array(5).fill(record.id));
    for (const row of returned) {
      expect(row).not.toHaveProperty("media");
    }
  });

  it("findById stays inside the org", async () => {
    const record = await started();
    expect(await repo.findById(org, record.id)).toEqual(record);
    expect(await repo.findById("org_other", record.id)).toBeNull();
    expect(await repo.findById(org, "prg_gone")).toBeNull();
  });

  it("update of the position leaves media alone", async () => {
    const record = await started();
    await repo.saveMedia(org, record.id, media);
    await repo.update(org, record.id, { position: { ast_1: { watched: 60 } } });
    expect(await repo.readMedia(org, record.id)).toEqual(media);
  });

  it("saveMedia leaves the position and the time of the last activity alone", async () => {
    const record = await started();
    const reported = await repo.update(org, record.id, { position: { ast_1: { watched: 60 } } });
    await repo.saveMedia(org, record.id, media);
    expect(await repo.findById(org, record.id)).toEqual(reported);
  });

  it("findById with forUpdate waits for a transaction that holds the row", async () => {
    const record = await started();
    const order: string[] = [];
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked = () => {};
    const holding = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const first = db.transaction(async (tx) => {
      const scoped = new DrizzleProgressRepository(tx);
      await scoped.findById(org, record.id, { forUpdate: true });
      locked();
      await released;
      await scoped.update(org, record.id, { position: { ast_1: { watched: 60 } } });
      order.push("first");
    });
    await holding;
    let waiting = (_pid: number) => {};
    const waitingPid = new Promise<number>((resolve) => {
      waiting = resolve;
    });
    const second = db.transaction(async (tx) => {
      const { rows } = await tx.execute<{ pid: number }>("select pg_backend_pid() as pid");
      waiting(rows[0]!.pid);
      const row = await new DrizzleProgressRepository(tx).findById(org, record.id, {
        forUpdate: true,
      });
      order.push("second");
      return row;
    });
    const pid = await waitingPid;
    await expect
      .poll(async () => {
        const { rows } = await pool.query<{ n: number }>(
          "select cardinality(pg_blocking_pids($1)) as n",
          [pid],
        );
        return rows[0]!.n;
      })
      .toBe(1);
    expect(order).toEqual([]);
    expect(await repo.findById(org, record.id)).toMatchObject({ position: null });
    release();
    await first;
    expect((await second)?.position).toEqual({ ast_1: { watched: 60 } });
    expect(order).toEqual(["first", "second"]);
  });
});
