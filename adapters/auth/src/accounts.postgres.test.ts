import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { inArray } from "drizzle-orm";
import { createDb, runMigrations } from "@headless-lms/adapter-db";
import * as authSchema from "@headless-lms/adapter-db/schema/better-auth";
import { BetterAuth } from "./better-auth.js";
import type { CreateAuthOptions } from "./types.js";

const url = process.env.TEST_DATABASE_URL;
const noop = async () => undefined;
const errors: unknown[] = [];
const logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: (...args: unknown[]) => errors.push(args),
  child: () => logger,
};

const API = "http://localhost:8100";
const PASSWORD = "correct horse battery";
const tag = Math.random().toString(36).slice(2, 10);

describe.skipIf(!url)("accounts on Postgres", () => {
  let db: ReturnType<typeof createDb>;
  let one: BetterAuth;
  let two: BetterAuth;
  let keyWrites = 0;
  const emails: string[] = [];

  function boot(): BetterAuth {
    return new BetterAuth({
      db,
      baseUrl: API,
      secret: "a".repeat(32),
      trustedOrigins: [API],
      logger: logger as unknown as CreateAuthOptions["logger"],
      hooks: {
        beforeUserCreate: noop,
        sendResetPassword: noop,
        onPasswordReset: noop,
        sendMagicLink: noop,
      } as unknown as CreateAuthOptions["hooks"],
      mcp: {
        oauthEnabled: false,
        resource: `${API}/mcp`,
        loginPage: "http://localhost:8101/login",
        consentPage: "http://localhost:8101/oauth/consent",
        orgPickerPage: "http://localhost:8101/onboarding/select-organization",
      },
    });
  }

  const send = (auth: BetterAuth, path: string, body: object, address = "203.0.113.1") =>
    auth.handler(
      new Request(`${API}/api/auth${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: API, "x-forwarded-for": address },
        body: JSON.stringify(body),
      }),
    );

  async function person(name: string): Promise<{ id: string; email: string }> {
    const email = `${name}-${tag}@example.com`;
    emails.push(email);
    const res = await send(one, "/sign-up/email", { email, password: PASSWORD, name });
    expect(res.status).toBe(200);
    const { user } = (await res.json()) as { user: { id: string } };
    return { id: user.id, email };
  }

  beforeAll(async () => {
    await runMigrations(url!);
    db = createDb(url!);
    const query = db.$client.query.bind(db.$client) as unknown as (
      ...args: unknown[]
    ) => Promise<{ rowCount: number | null }>;
    db.$client.query = (async (...args: unknown[]) => {
      const sent = args[0] as string | { text: string };
      const result = await query(...args);
      if ((typeof sent === "string" ? sent : sent.text).startsWith('update "ba_apikey"')) {
        keyWrites += result.rowCount ?? 0;
      }
      return result;
    }) as unknown as typeof db.$client.query;
    one = boot();
    two = boot();
  });

  beforeEach(() => {
    keyWrites = 0;
    errors.length = 0;
  });

  afterAll(async () => {
    if (db) {
      await db.delete(authSchema.apikey).where(inArray(authSchema.apikey.name, [`CI ${tag}`]));
      await db.delete(authSchema.user).where(inArray(authSchema.user.email, emails));
      await db.$client.end();
    }
  });

  it("writes to an API key at most once for a burst of requests", async () => {
    const { id } = await person("emma");
    const { key, id: keyId } = await one.create("org_1", id, {
      name: `CI ${tag}`,
      roleKey: "member",
    });
    const headers = { "x-api-key": key };
    const grants = await Promise.all(Array.from({ length: 50 }, () => one.verifyApiKey(headers)));
    expect(grants.every((grant) => grant?.userId === id)).toBe(true);
    await vi.waitFor(async () =>
      expect((await one.list("org_1", id))[0]?.lastUsedAt).toBeInstanceOf(Date),
    );
    for (let request = 0; request < 10; request++) {
      expect(await two.verifyApiKey(headers)).not.toBeNull();
    }
    expect(keyWrites).toBe(1);
    expect(errors).toEqual([]);

    await one.revoke("org_1", id, keyId);
    expect(await two.verifyApiKey(headers)).toBeNull();
  });
});
