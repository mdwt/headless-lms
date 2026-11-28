import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { genId } from "@headless-lms/core/shared/id";
import { createDb, runMigrations } from "@headless-lms/adapter-db";
import { type Auth, BetterAuth } from "./better-auth.js";
import type { CreateAuthOptions } from "./types.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("api keys and connected apps on Postgres", () => {
  let db: ReturnType<typeof createDb>;
  let auth: BetterAuth;
  const sarah = genId("user");
  const james = genId("user");
  const org = genId("organization");
  const other = genId("organization");
  const page = { page: 1, pageSize: 20 };

  async function key(
    referenceId: string,
    orgId: string,
    name: string,
    createdAt: string,
    lastRequest: string | null = null,
  ): Promise<string> {
    const id = genId("user");
    await db.$client.query(
      `insert into ba_apikey (id, name, start, reference_id, key, metadata, created_at, updated_at, last_request)
       values ($1, $2, 'hlms_a', $3, $1, $4, $5, $5, $6)`,
      [
        id,
        name,
        referenceId,
        JSON.stringify({ organizationId: orgId, role: "member" }),
        createdAt,
        lastRequest,
      ],
    );
    return id;
  }

  async function client(clientId: string, name: string | null): Promise<void> {
    await db.$client.query(
      "insert into ba_oauth_client (id, client_id, name, redirect_uris) values ($1, $2, $3, $4)",
      [genId("user"), clientId, name, ["https://app.test/callback"]],
    );
  }

  async function consent(clientId: string, userId: string, orgId: string, createdAt: string) {
    await db.$client.query(
      `insert into ba_oauth_consent (id, client_id, user_id, reference_id, scopes, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $6)`,
      [genId("user"), clientId, userId, orgId, ["courses:read"], createdAt],
    );
  }

  beforeAll(async () => {
    await runMigrations(url!);
    db = createDb(url!);
    auth = new BetterAuth(
      {
        db,
        baseUrl: "http://localhost:8100",
        mcp: { oauthEnabled: true },
      } as unknown as CreateAuthOptions,
      {} as Auth,
    );
    for (const id of [sarah, james]) {
      await db.$client.query(
        "insert into ba_user (id, name, email, email_verified, created_at, updated_at) values ($1, $1, $2, true, now(), now())",
        [id, `${id}@test`],
      );
    }
    await key(sarah, org, "Deploys", "2026-11-01T09:00:00Z", "2026-11-20T09:00:00Z");
    await key(sarah, org, "analytics", "2026-11-03T09:00:00Z");
    await key(sarah, org, "Backups", "2026-11-02T09:00:00Z", "2026-11-10T09:00:00Z");
    await key(sarah, other, "Elsewhere", "2026-11-04T09:00:00Z");
    await key(james, org, "James's key", "2026-11-05T09:00:00Z");
    const zapier = `cli_${sarah}`;
    const notes = `cln_${sarah}`;
    const bare = `clb_${sarah}`;
    await client(zapier, "Zapier");
    await client(notes, "Course notes");
    await client(bare, null);
    await consent(zapier, sarah, org, "2026-11-01T09:00:00Z");
    await consent(notes, sarah, org, "2026-11-03T09:00:00Z");
    await consent(bare, sarah, org, "2026-11-02T09:00:00Z");
    await consent(zapier, sarah, other, "2026-11-04T09:00:00Z");
    await consent(zapier, james, org, "2026-11-05T09:00:00Z");
  });

  afterAll(async () => {
    await db?.$client.end();
  });

  it("pages your keys in this organization, newest first", async () => {
    const keys = await auth.list(org, sarah, page);
    expect(keys.total).toBe(3);
    expect(keys.rows.map((row) => row.name)).toEqual(["analytics", "Backups", "Deploys"]);
    const second = await auth.list(org, sarah, { page: 2, pageSize: 2 });
    expect(second.rows.map((row) => row.name)).toEqual(["Deploys"]);
    expect(second.total).toBe(3);
  });

  it("searches and sorts your keys", async () => {
    const byName = await auth.list(org, sarah, { ...page, sort: "name" });
    expect(byName.rows.map((row) => row.name)).toEqual(["analytics", "Backups", "Deploys"]);
    const used = await auth.list(org, sarah, { ...page, sort: "-lastUsedAt" });
    expect(used.rows.map((row) => row.name)).toEqual(["Deploys", "Backups", "analytics"]);
    const found = await auth.list(org, sarah, { ...page, search: "back" });
    expect(found.rows.map((row) => row.name)).toEqual(["Backups"]);
    expect((await auth.list(org, sarah, { ...page, search: "%" })).total).toBe(0);
  });

  it("pages the apps you connected to this organization", async () => {
    const apps = await auth.listConnectedApps(org, sarah, page);
    expect(apps.total).toBe(3);
    expect(apps.rows.map((row) => row.name)).toEqual(["Course notes", `clb_${sarah}`, "Zapier"]);
    expect(apps.rows[2]).toMatchObject({
      clientId: `cli_${sarah}`,
      iconUrl: null,
      scopes: ["courses:read"],
      connectedAt: new Date("2026-11-01T09:00:00Z"),
    });
    const byName = await auth.listConnectedApps(org, sarah, { ...page, sort: "name" });
    expect(byName.rows.map((row) => row.name)).toEqual(["clb_" + sarah, "Course notes", "Zapier"]);
    const found = await auth.listConnectedApps(org, sarah, { ...page, search: "zap" });
    expect(found.rows.map((row) => row.clientId)).toEqual([`cli_${sarah}`]);
  });
});
