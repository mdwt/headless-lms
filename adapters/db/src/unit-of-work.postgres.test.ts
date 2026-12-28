import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { sql } from "drizzle-orm";
import { genId } from "@headless-lms/core/shared/id";
import { createDb, type Tx } from "./client.js";
import { runMigrations } from "./migrate.js";
import { DrizzleUnitOfWork } from "./unit-of-work.js";
import { DrizzleIdentityRepository } from "./repositories/identity.js";
import { DrizzleOutboxAppender } from "./repositories/outbox.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("DrizzleUnitOfWork on Postgres", () => {
  let db: ReturnType<typeof createDb>;
  let observer: pg.Pool;
  let repo: DrizzleIdentityRepository;
  let outer: DrizzleUnitOfWork<Scope>;
  let inner: DrizzleUnitOfWork<Scope>;

  type Scope = { tx: Tx; identity: DrizzleIdentityRepository; outbox: DrizzleOutboxAppender };
  const scope = (tx: Tx): Scope => ({
    tx,
    identity: new DrizzleIdentityRepository(tx),
    outbox: new DrizzleOutboxAppender(tx),
  });

  const newUser = (identity: DrizzleIdentityRepository) => {
    const id = genId("user");
    return identity.insertUser({ id, email: `${id}@test` });
  };

  const committedUser = async (id: string) =>
    (await observer.query("select id from users where id = $1", [id])).rowCount;

  const committedEvents = async (orgId: string) =>
    (await observer.query("select id from event_outbox where org_id = $1", [orgId])).rowCount;

  const event = (orgId: string) => ({
    type: "identity.user.created" as const,
    version: 1,
    orgId,
    data: {},
  });

  beforeAll(async () => {
    await runMigrations(url!);
    db = createDb(url!, undefined, { max: 4 });
    observer = new pg.Pool({ connectionString: url, max: 2 });
    repo = new DrizzleIdentityRepository(db);
    outer = new DrizzleUnitOfWork(db, scope);
    inner = new DrizzleUnitOfWork(db, scope);
  });

  afterAll(async () => {
    await db.$client.end();
    await observer.end();
  });

  it("an inner unit of work commits together with the outer one", async () => {
    const orgId = genId("organization");
    const ids = await outer.run(async (o) => {
      const sarah = await newUser(o.identity);
      const james = await inner.run(async (i) => {
        const user = await newUser(i.identity);
        await i.outbox.append([event(orgId)]);
        return user;
      });
      expect(await committedUser(james.id)).toBe(0);
      expect(await committedEvents(orgId)).toBe(0);
      return [sarah.id, james.id];
    });
    for (const id of ids) {
      expect(await committedUser(id)).toBe(1);
    }
    expect(await committedEvents(orgId)).toBe(1);
  });

  it("an inner unit of work runs in the outer one's transaction", async () => {
    await outer.run(async (o) => {
      const [{ id: outerTx }] = (
        await o.tx.execute<{ id: string }>(sql`select txid_current()::text as id`)
      ).rows as [{ id: string }];
      const innerTx = await inner.run(async (i) => {
        const [row] = (await i.tx.execute<{ id: string }>(sql`select txid_current()::text as id`))
          .rows;
        return row!.id;
      });
      expect(innerTx).toBe(outerTx);
    });
  });

  it("an inner throw rolls back everything", async () => {
    const orgId = genId("organization");
    const ids: string[] = [];
    await expect(
      outer.run(async (o) => {
        ids.push((await newUser(o.identity)).id);
        await o.outbox.append([event(orgId)]);
        await inner.run(async (i) => {
          ids.push((await newUser(i.identity)).id);
          throw new Error("inner failed");
        });
      }),
    ).rejects.toThrow("inner failed");
    for (const id of ids) {
      expect(await committedUser(id)).toBe(0);
    }
    expect(await committedEvents(orgId)).toBe(0);
  });

  it("an inner throw rolls back everything even when the outer work catches it", async () => {
    const orgId = genId("organization");
    const ids: string[] = [];
    await expect(
      outer.run(async (o) => {
        ids.push((await newUser(o.identity)).id);
        await inner
          .run(async (i) => {
            ids.push((await newUser(i.identity)).id);
            await i.outbox.append([event(orgId)]);
            throw new Error("inner failed");
          })
          .catch(() => {});
        return "done";
      }),
    ).rejects.toThrow("inner failed");
    for (const id of ids) {
      expect(await committedUser(id)).toBe(0);
    }
    expect(await committedEvents(orgId)).toBe(0);
  });

  it("an outer throw after the inner finished rolls back the inner's writes and outbox rows", async () => {
    const orgId = genId("organization");
    let james = "";
    await expect(
      outer.run(async () => {
        james = await inner.run(async (i) => {
          const user = await newUser(i.identity);
          await i.outbox.append([event(orgId)]);
          return user.id;
        });
        throw new Error("outer failed");
      }),
    ).rejects.toThrow("outer failed");
    expect(await committedUser(james)).toBe(0);
    expect(await committedEvents(orgId)).toBe(0);
  });

  it("repository reads inside the outer work see its uncommitted writes", async () => {
    await outer.run(async (o) => {
      const sarah = await newUser(o.identity);
      expect(await committedUser(sarah.id)).toBe(0);
      expect((await repo.findUserById(sarah.id))?.id).toBe(sarah.id);
      const seenInside = await inner.run(async (i) => i.identity.findUserById(sarah.id));
      expect(seenInside?.id).toBe(sarah.id);
    });
  });

  it("a read issued after the work committed goes to the pool", async () => {
    let later: Promise<unknown> = Promise.resolve();
    const id = await outer.run(async (o) => {
      const sarah = await newUser(o.identity);
      later = new Promise((resolve) => setTimeout(resolve, 50)).then(() =>
        repo.findUserById(sarah.id),
      );
      return sarah.id;
    });
    expect(((await later) as { id: string } | null)?.id).toBe(id);
  });

  it("two concurrent independent units of work do not share a transaction", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const txid = async (tx: Tx) =>
      (
        (await tx.execute<{ id: string }>(sql`select txid_current()::text as id`)).rows[0] as {
          id: string;
        }
      ).id;
    const first = outer.run(async (o) => {
      const user = await newUser(o.identity);
      const id = await txid(o.tx);
      await gate;
      throw Object.assign(new Error("first failed"), { user: user.id, txid: id });
    });
    const second = inner.run(async (i) => {
      const user = await newUser(i.identity);
      const id = await txid(i.tx);
      expect((await repo.findUserById(user.id))?.id).toBe(user.id);
      release();
      return { user: user.id, txid: id };
    });
    const [failed, committed] = await Promise.allSettled([first, second]);
    expect(failed.status).toBe("rejected");
    expect(committed.status).toBe("fulfilled");
    const lost = (failed as PromiseRejectedResult).reason as { user: string; txid: string };
    const kept = (committed as PromiseFulfilledResult<{ user: string; txid: string }>).value;
    expect(lost.txid).not.toBe(kept.txid);
    expect(await committedUser(lost.user)).toBe(0);
    expect(await committedUser(kept.user)).toBe(1);
  });
});
