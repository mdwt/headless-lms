import { beforeAll, describe, expect, it } from "vitest";
import { betterAuth } from "better-auth";
import { getSchema } from "better-auth/db";
import { memoryAdapter } from "better-auth/adapters/memory";
import { buildAuthOptions } from "./better-auth.js";
import type { CreateAuthOptions } from "./types.js";

const noop = async () => undefined;
const logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => logger,
};

const ORIGIN = "http://localhost:8100";

function limitedAuth() {
  const options = buildAuthOptions({
    db: {} as CreateAuthOptions["db"],
    baseUrl: ORIGIN,
    secret: "a".repeat(32),
    trustedOrigins: [],
    logger: logger as unknown as CreateAuthOptions["logger"],
    hooks: { beforeUserCreate: noop } as unknown as CreateAuthOptions["hooks"],
    mcp: {
      oauthEnabled: false,
      resource: `${ORIGIN}/mcp`,
      loginPage: "http://localhost:8101/login",
      consentPage: "http://localhost:8101/oauth/consent",
      orgPickerPage: "http://localhost:8101/onboarding/select-organization",
    },
  });
  const tables = Object.fromEntries(Object.keys(getSchema(options)).map((model) => [model, []]));
  return betterAuth({
    ...options,
    database: memoryAdapter(tables),
    rateLimit: { ...options.rateLimit, enabled: true, storage: "memory" },
    telemetry: { enabled: false },
  });
}

describe("the limit on reading a session", () => {
  const auth = limitedAuth();
  let cookie: string;

  const read = async (path: string, address: string, sent?: string) => {
    const response = await auth.handler(
      new Request(`${ORIGIN}/api/auth${path}`, {
        headers: { "x-forwarded-for": address, ...(sent && { cookie: sent }) },
      }),
    );
    return { status: response.status, body: (await response.json()) as unknown };
  };

  const statuses = async (path: string, address: string, sent?: string) => {
    const seen = new Set<number>();
    for (let count = 0; count < 150; count++) {
      seen.add((await read(path, address, sent)).status);
    }
    return [...seen];
  };

  beforeAll(async () => {
    const response = await auth.handler(
      new Request(`${ORIGIN}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.20" },
        body: JSON.stringify({
          name: "Sarah Lee",
          email: "sarah@example.com",
          password: "a-long-password",
        }),
      }),
    );
    expect(response.status).toBe(200);
    cookie = response.headers
      .getSetCookie()
      .map((line) => line.split(";")[0])
      .join("; ");
  });

  it.each(["/get-session", "/list-sessions", "/organization/list"])(
    "does not count %s for a signed-in person",
    async (path) => {
      expect(await statuses(path, "203.0.113.21", cookie)).toEqual([200]);
    },
  );

  it("still answers a signed-in person at an address that has used up its reads", async () => {
    expect(await statuses("/get-session", "203.0.113.22")).toEqual([200, 429]);
    expect(await read("/get-session", "203.0.113.22", cookie)).toMatchObject({
      status: 200,
      body: { user: { email: "sarah@example.com" } },
    });
  });

  it("counts reads with a cookie the API did not sign", async () => {
    const forged = cookie.replace(/session_token=[^.;]+/, "session_token=made-up");
    expect(forged).not.toBe(cookie);
    expect(await statuses("/get-session", "203.0.113.23", forged)).toEqual([200, 429]);
    expect(
      await statuses("/get-session", "203.0.113.24", "better-auth.session_token=unsigned"),
    ).toEqual([200, 429]);
  });
});
