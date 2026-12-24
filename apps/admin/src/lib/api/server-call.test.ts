import { beforeEach, describe, expect, it, vi } from "vitest";

const incoming = vi.hoisted(() => ({
  headers: new Headers(),
  cookie: "better-auth.session_token=abc",
}));

const sdk = vi.hoisted(() => ({
  onError: (_error: unknown, _response?: Response): unknown => undefined,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ toString: () => incoming.cookie }),
  headers: async () => incoming.headers,
}));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@headless-lms/sdk", () => ({
  configureSdk: (config: { onError: typeof sdk.onError }) => {
    sdk.onError = config.onError;
  },
}));
vi.mock("../auth/server-session", () => ({
  requireOrgSession: async () => ({ status: "authenticated" }),
}));

import { authHeaders } from "./server-call";

beforeEach(() => {
  incoming.headers = new Headers();
  incoming.cookie = "better-auth.session_token=abc";
  vi.stubEnv("ADMIN_APP_URL", "");
});

describe("authHeaders", () => {
  it("forwards the session cookie and the request origin", async () => {
    incoming.headers.set("origin", "https://admin.example.com/courses");
    const { headers } = await authHeaders();
    expect(headers.cookie).toBe("better-auth.session_token=abc");
    expect(headers.origin).toBe("https://admin.example.com");
    expect(headers["x-request-id"]).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  });

  it("derives the origin from the host when the request has none", async () => {
    incoming.headers.set("x-forwarded-proto", "https");
    incoming.headers.set("x-forwarded-host", "admin.example.com");
    expect((await authHeaders()).headers.origin).toBe("https://admin.example.com");

    incoming.headers = new Headers({ host: "localhost:8001" });
    expect((await authHeaders()).headers.origin).toBe("http://localhost:8001");
  });

  it("uses ADMIN_APP_URL when the request names no origin or host", async () => {
    vi.stubEnv("ADMIN_APP_URL", "https://admin.example.com/app");
    expect((await authHeaders()).headers.origin).toBe("https://admin.example.com");
  });

  it("does not invent a localhost origin", async () => {
    const { headers } = await authHeaders();
    expect(headers.origin).toBeUndefined();
    expect(JSON.stringify(headers)).not.toContain("localhost");
  });
});

describe("a failed API call", () => {
  it("that got no answer reads as an API that cannot be reached", () => {
    expect(sdk.onError(new TypeError("fetch failed"))).toMatchObject({
      status: 502,
      message: "We couldn't reach the server. Try again in a moment.",
    });
  });

  it("that was answered keeps the API's status and message", () => {
    const answer = new Response(null, { status: 409 });
    expect(sdk.onError({ error: "conflict", message: "Taken" }, answer)).toMatchObject({
      status: 409,
      message: "Taken",
      code: "conflict",
    });
  });
});
