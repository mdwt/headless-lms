import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { createDb, runMigrations } from "@headless-lms/adapter-db";
import { createAuth } from "./better-auth.js";
import type { CreateAuthOptions } from "./types.js";

const url = process.env.TEST_DATABASE_URL;

const logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => logger,
};

describe.skipIf(!url)("seeding the MCP resource on Postgres", () => {
  let db: ReturnType<typeof createDb>;
  const api = `https://api-${Math.random().toString(36).slice(2, 10)}.platform.test`;

  beforeAll(async () => {
    await runMigrations(url!);
    db = createDb(url!);
  });

  afterAll(async () => {
    await db?.execute(sql`delete from ba_oauth_resource where identifier = ${`${api}/mcp`}`);
    await db?.$client.end();
  });

  function boot() {
    return createAuth({
      db,
      baseUrl: api,
      secret: "a".repeat(32),
      trustedOrigins: [api],
      logger: logger as unknown as CreateAuthOptions["logger"],
      hooks: {} as unknown as CreateAuthOptions["hooks"],
      mcp: {
        oauthEnabled: true,
        resource: `${api}/mcp`,
        loginPage: `${api}/login`,
        consentPage: `${api}/oauth/consent`,
        orgPickerPage: `${api}/onboarding/select-organization`,
      },
    });
  }

  it("starts every instance when several start at once on a database without the resource", async () => {
    const started = await Promise.allSettled(
      Array.from({ length: 8 }, () => boot().$context),
    );

    expect(started.filter((result) => result.status === "rejected")).toEqual([]);
    const rows = await db.execute(
      sql`select identifier from ba_oauth_resource where identifier = ${`${api}/mcp`}`,
    );
    expect(rows.rows).toHaveLength(1);
  });
});
