import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { connectionDetailSchema, connectionListItemSchema } from "@headless-lms/core/schemas";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import { genId } from "@headless-lms/core/shared/id";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import { runMigrations } from "../migrate.js";
import { DrizzleIntegrationsQueries } from "./integrations.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("integrations queries on Postgres", () => {
  let pool: pg.Pool;
  let queries: DrizzleIntegrationsQueries;
  const org = genId("organization");
  const elsewhere = genId("organization");
  const scope: QueryScope = { orgId: org, viewerId: "ou_sarah" };
  const outside: QueryScope = { orgId: elsewhere, viewerId: "ou_zoe" };
  const stripe = genId("connection");
  const slack = genId("connection");
  const foreign = genId("connection");
  const credentialRefs: string[] = [];

  async function connection(
    orgId: string,
    id: string,
    integrationId: string,
    config: Record<string, unknown>,
    active: boolean,
    at: string,
  ): Promise<void> {
    const credentialRef = genId("credential");
    credentialRefs.push(credentialRef);
    await pool.query("insert into credentials (org_id, id, ciphertext) values ($1, $2, 'sealed')", [
      orgId,
      credentialRef,
    ]);
    await pool.query(
      `insert into connections (org_id, id, integration_id, config, active, credential_ref, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $7)`,
      [orgId, id, integrationId, JSON.stringify(config), active, credentialRef, at],
    );
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    queries = new DrizzleIntegrationsQueries(drizzle(pool));
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    for (const [id, name] of [
      [org, "Spanish in 90 Days"],
      [elsewhere, "Glass School"],
    ] as const) {
      await pool.query(
        "insert into organizations (id, name, slug, created_by) values ($1, $2, $1, $3)",
        [id, name, owner],
      );
    }
    await connection(org, stripe, "stripe", { mode: "live" }, true, "2026-10-02T09:00:00Z");
    await connection(org, slack, "slack", {}, false, "2026-10-01T09:00:00Z");
    await connection(
      elsewhere,
      foreign,
      "slack",
      { channel: "#kiln" },
      true,
      "2026-10-03T09:00:00Z",
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  describe("listConnections", () => {
    it("lists the connections of the organization by integration, without their credential", async () => {
      const rows = await queries.listConnections(scope);

      expect(rows).toEqual([
        {
          orgId: org,
          id: slack,
          integrationId: "slack",
          config: {},
          active: false,
          createdAt: new Date("2026-10-01T09:00:00Z"),
          updatedAt: new Date("2026-10-01T09:00:00Z"),
        },
        {
          orgId: org,
          id: stripe,
          integrationId: "stripe",
          config: { mode: "live" },
          active: true,
          createdAt: new Date("2026-10-02T09:00:00Z"),
          updatedAt: new Date("2026-10-02T09:00:00Z"),
        },
      ]);
      for (const row of rows) {
        expect(row).not.toHaveProperty("credentialRef");
        expect(connectionListItemSchema.parse(row)).toEqual(row);
      }
      for (const credentialRef of credentialRefs) {
        expect(JSON.stringify(rows)).not.toContain(credentialRef);
      }
    });

    it("keeps to the organization of the scope", async () => {
      const rows = await queries.listConnections(outside);

      expect(rows.map((row) => row.id)).toEqual([foreign]);
    });
  });

  describe("getConnection", () => {
    it("reads one connection in the shape of a list row", async () => {
      const [, listed] = await queries.listConnections(scope);
      const found = await queries.getConnection(stripe, scope);

      expect(found).toEqual(listed);
      expect(connectionDetailSchema.parse(found)).toEqual(found);
    });

    it("answers not found for an unknown id and another organization's connection", async () => {
      await expect(queries.getConnection("con_missing", scope)).rejects.toThrow(NotFoundError);
      await expect(queries.getConnection(foreign, scope)).rejects.toThrow(NotFoundError);
    });
  });
});
