import { beforeEach, describe, expect, it, vi } from "vitest";

const incoming = vi.hoisted(() => ({ cookie: "better-auth.session_token=abc" }));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ toString: () => incoming.cookie }),
  headers: async () => new Headers({ host: "learn.example.com" }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock("@/lib/app", () => ({ requireCourseApp: async () => {} }));
vi.mock("@/lib/api/api-url", () => ({ API_URL: "http://api.test" }));
vi.mock("@/lib/api/shared", () => import("../api/shared"));
vi.mock("@/lib/api/visitor", () => import("../api/visitor"));

import { getServerSession, requireAuth } from "./server-session";

function answer(response: () => Response) {
  const fetched = vi.fn(async () => response());
  vi.stubGlobal("fetch", fetched);
  return fetched;
}

beforeEach(() => {
  incoming.cookie = "better-auth.session_token=abc";
});

describe("the session check", () => {
  it("resolves a signed-in learner", async () => {
    answer(() => Response.json({ user: { id: "usr_1", name: "Ada", email: "ada@example.com" } }));
    expect((await requireAuth()).user).toEqual({
      id: "usr_1",
      name: "Ada",
      email: "ada@example.com",
      image: null,
    });
  });

  it.each([
    ["a 401", () => new Response(null, { status: 401 })],
    ["an empty session", () => Response.json(null)],
  ])("sends %s to the login page", async (_, response) => {
    answer(response);
    expect(await getServerSession()).toBeNull();
    await expect(requireAuth()).rejects.toThrow("redirect /login");
  });

  it("asks nothing for a request without a cookie", async () => {
    incoming.cookie = "";
    const fetched = answer(() => Response.json(null));
    await expect(requireAuth()).rejects.toThrow("redirect /login");
    expect(fetched).not.toHaveBeenCalled();
  });

  it.each([429, 500, 503])("does not take a %i for signed out", async (status) => {
    answer(() => new Response(null, { status }));
    await expect(getServerSession()).rejects.toMatchObject({ status });
    await expect(requireAuth()).rejects.toMatchObject({ status });
  });
});
