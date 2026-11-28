import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Connection } from "@headless-lms/core/integrations";
import { genId } from "@headless-lms/core/shared/id";
import { runMigrations } from "../migrate.js";
import { DrizzleConnectionsRepository } from "./integrations.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("connections on Postgres", () => {
  let pool: pg.Pool;
  let repo: DrizzleConnectionsRepository;
  const owner = genId("user");
  const org = genId("organization");
  const other = genId("organization");
  const created: Connection[] = [];

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    repo = new DrizzleConnectionsRepository(drizzle(pool));
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    for (const id of [org, other]) {
      await pool.query(
        "insert into organizations (id, name, slug, owner_id) values ($1, 'Org', $1, $2)",
        [id, owner],
      );
    }
    const at = new Date("2026-11-01T00:00:00.000Z");
    for (const [i, integrationId] of ["slack", "stripe", "crm"].entries()) {
      const credentialRef = genId("credential");
      await pool.query("insert into credentials (org_id, id, ciphertext) values ($1, $2, 'x')", [
        org,
        credentialRef,
      ]);
      created.push(
        await repo.insert(org, {
          orgId: org,
          id: genId("connection"),
          integrationId,
          config: {},
          active: true,
          credentialRef,
          createdAt: new Date(at.getTime() + i * 60_000),
          updatedAt: at,
        }),
      );
    }
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("pages an organization's connections, searched and sorted", async () => {
    const [slack, stripe, crm] = created;
    const ids = async (query: Parameters<typeof repo.list>[1]) =>
      (await repo.list(org, query)).rows.map((row) => row.id);
    expect(await repo.list(org, { page: 1, pageSize: 2 })).toMatchObject({
      total: 3,
      page: 1,
      pageSize: 2,
    });
    expect(await ids({ page: 1, pageSize: 10 })).toEqual([crm!.id, slack!.id, stripe!.id]);
    expect(await ids({ page: 2, pageSize: 2 })).toEqual([stripe!.id]);
    expect(await ids({ page: 1, pageSize: 10, sort: "-createdAt" })).toEqual([
      crm!.id,
      stripe!.id,
      slack!.id,
    ]);
    expect(await ids({ page: 1, pageSize: 10, search: "STR" })).toEqual([stripe!.id]);
    expect(
      await ids({
        page: 1,
        pageSize: 10,
        integrationId: [slack!.integrationId, stripe!.integrationId, "missing"],
      }),
    ).toEqual([slack!.id, stripe!.id]);
    expect((await repo.list(other, { page: 1, pageSize: 10 })).total).toBe(0);
  });
});
