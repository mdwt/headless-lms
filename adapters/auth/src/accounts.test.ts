import { describe, expect, it, vi } from "vitest";
import { betterAuth } from "better-auth";
import { getSchema } from "better-auth/db";
import { memoryAdapter } from "better-auth/adapters/memory";
import { buildAuthOptions } from "./better-auth.js";
import type { CreateAuthOptions } from "./types.js";

const API = "https://api.platform.test";
const ADMIN = "https://admin.platform.test";
const PASSWORD = "correct horse battery";
const NEW_PASSWORD = "a new long password";
const SARAH = "sarah@example.com";
const JAMES = "james@example.com";

const logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => logger,
};

function world() {
  const resets: { email: string; token: string }[] = [];
  const links: string[] = [];
  const changed: string[] = [];
  const options = buildAuthOptions({
    db: {} as CreateAuthOptions["db"],
    baseUrl: API,
    secret: "a".repeat(32),
    trustedOrigins: [ADMIN],
    logger: logger as unknown as CreateAuthOptions["logger"],
    hooks: {
      beforeUserCreate: async () => undefined,
      sendResetPassword: async (data: { user: { email: string }; token: string }) => {
        resets.push({ email: data.user.email, token: data.token });
      },
      onPasswordReset: async (data: { user: { email: string } }) => {
        changed.push(data.user.email);
      },
      sendMagicLink: async ({ url }: { url: string }) => {
        links.push(url);
      },
    } as unknown as CreateAuthOptions["hooks"],
    mcp: {
      oauthEnabled: false,
      resource: `${API}/mcp`,
      loginPage: `${ADMIN}/login`,
      consentPage: `${ADMIN}/oauth/consent`,
      orgPickerPage: `${ADMIN}/onboarding/select-organization`,
    },
  });
  const tables = Object.fromEntries(Object.keys(getSchema(options)).map((model) => [model, []]));
  const auth = betterAuth({
    ...options,
    database: memoryAdapter(tables),
    rateLimit: { enabled: false },
    telemetry: { enabled: false },
  });

  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    auth.handler(
      new Request(`${API}/api/auth${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ADMIN, ...headers },
        body: JSON.stringify(body),
      }),
    );
  const signUp = (email: string) =>
    post("/sign-up/email", { email, password: PASSWORD, name: "Sarah Lee" });
  const signIn = (email: string, password = PASSWORD) =>
    post("/sign-in/email", { email, password });
  const resetToken = async (email: string) => {
    const at = resets.length;
    expect((await post("/request-password-reset", { email })).status).toBe(200);
    await vi.waitFor(() => expect(resets).toHaveLength(at + 1));
    return resets[at]!.token;
  };
  const reset = (token: string, newPassword = NEW_PASSWORD) =>
    post("/reset-password", { token, newPassword });
  const count = async (model: string) => (await auth.$context).adapter.count({ model });

  return {
    auth,
    links,
    changed,
    post,
    signUp,
    signIn,
    resetToken,
    reset,
    count,
  };
}

const cookieOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");

describe("the reset links of an account", () => {
  it("all end once the password is reset with one of them", async () => {
    const w = world();
    await w.signUp(SARAH);
    await w.signUp(JAMES);
    const older = await w.resetToken(SARAH);
    const newer = await w.resetToken(SARAH);
    const other = await w.resetToken(JAMES);

    expect((await w.reset(newer)).status).toBe(200);
    const refused = await w.reset(older, "another long password");
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ code: "INVALID_TOKEN" });

    expect((await w.signIn(SARAH, NEW_PASSWORD)).status).toBe(200);
    expect((await w.signIn(SARAH, "another long password")).status).toBe(401);
    expect(w.changed).toEqual([SARAH]);
    expect((await w.reset(other)).status).toBe(200);
  });

  it("end when the password is changed by the signed-in person", async () => {
    const w = world();
    const cookie = cookieOf(await w.signUp(SARAH));
    const token = await w.resetToken(SARAH);
    const change = (currentPassword: string) =>
      w.post("/change-password", { currentPassword, newPassword: NEW_PASSWORD }, { cookie });

    expect((await change("not the password")).status).toBe(400);
    expect(await w.count("verification")).toBe(1);

    expect((await change(PASSWORD)).status).toBe(200);
    expect(await w.count("verification")).toBe(0);
    expect((await w.reset(token)).status).toBe(400);
  });

  it("leave an outstanding sign-in link alone", async () => {
    const w = world();
    await w.signUp(SARAH);
    await w.post("/sign-in/magic-link", { email: SARAH, callbackURL: `${ADMIN}/` });
    await vi.waitFor(() => expect(w.links).toHaveLength(1));

    expect((await w.reset(await w.resetToken(SARAH))).status).toBe(200);
    const opened = await w.auth.handler(new Request(w.links[0]!, { redirect: "manual" }));
    expect(cookieOf(opened)).toContain("session_token");
  });
});
