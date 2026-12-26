import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api/api-url", () => ({ API_URL: "http://api.internal:8000" }));
vi.mock("@/lib/api/visitor", () => import("../../../lib/api/visitor"));

import { NextRequest } from "next/server";

import { GET } from "./route";

const PERMISSIONS = "http://api.internal:8000/api/access/permissions";
const SIGN_OUT = "http://api.internal:8000/api/auth/sign-out";
const EXPIRED = "better-auth.session_token=; Path=/; Max-Age=0";

function api(membership: () => Response, signOut = () => signedOut()) {
  const fetched = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url) =>
    url === SIGN_OUT ? signOut() : membership(),
  );
  vi.stubGlobal("fetch", fetched);
  return fetched;
}

const signedOut = () => new Response("{}", { status: 200, headers: { "set-cookie": EXPIRED } });

const lost = () => {
  throw new TypeError("fetch failed");
};

const visit = (cookie = "better-auth.session_token=abc") =>
  GET(
    new NextRequest("http://student.internal:8002/session/reset", {
      headers: {
        "x-forwarded-host": "learn.example.com",
        "x-forwarded-proto": "https",
        "x-forwarded-for": "203.0.113.7",
        ...(cookie && { cookie }),
      },
    }),
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GET /session/reset", () => {
  it.each([
    ["accepts", () => Response.json({ orgUserId: "ou_1" })],
    ["answers 403 for", () => new Response(null, { status: 403 })],
    ["cannot check", () => new Response(null, { status: 503 })],
    ["does not answer for", lost],
  ])("leaves a session alone that the API %s", async (_, membership) => {
    const fetched = api(membership);
    const response = await visit();
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://learn.example.com/");
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(fetched.mock.calls.map(([url]) => url)).toEqual([PERMISSIONS]);
  });

  it("signs out a session that the API refuses", async () => {
    const fetched = api(() => new Response(null, { status: 401 }));
    const response = await visit();
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://learn.example.com/login");
    expect(response.headers.getSetCookie()).toEqual([EXPIRED]);
    expect(fetched.mock.calls.map(([url]) => url)).toEqual([PERMISSIONS, SIGN_OUT]);
    for (const [, init] of fetched.mock.calls) {
      expect(init?.headers).toMatchObject({
        cookie: "better-auth.session_token=abc",
        origin: "https://learn.example.com",
        "x-forwarded-for": "203.0.113.7",
      });
    }
  });

  it("still leads to the login page when the sign-out fails", async () => {
    api(() => new Response(null, { status: 401 }), lost);
    const response = await visit();
    expect(response.headers.get("location")).toBe("https://learn.example.com/login");
  });

  it("asks nothing for a visitor without a session", async () => {
    const fetched = api(() => new Response(null, { status: 401 }));
    const response = await visit("");
    expect(response.headers.get("location")).toBe("https://learn.example.com/login");
    expect(fetched).not.toHaveBeenCalled();
  });
});
