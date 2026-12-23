import { beforeEach, describe, expect, it, vi } from "vitest";

const incoming = vi.hoisted(() => ({ cookie: "better-auth.session_token=abc" }));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ toString: () => incoming.cookie }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));

import { UNREACHABLE } from "../api/refusal";
import { getServerSession, requireAuth, requireOrgSession } from "./server-session";

const session = {
  user: { id: "usr_1", name: "Ada", email: "ada@example.com" },
  session: { activeOrganizationId: "org_1" },
};
const organizations = [{ id: "org_1", name: "Academy", slug: "academy" }];

function api(answers: { session?: () => Response; organizations?: () => Response }) {
  const fetched = vi.fn(async (url: string) =>
    url.endsWith("/get-session")
      ? (answers.session ?? (() => Response.json(session)))()
      : (answers.organizations ?? (() => Response.json(organizations)))(),
  );
  vi.stubGlobal("fetch", fetched);
  return fetched;
}

beforeEach(() => {
  incoming.cookie = "better-auth.session_token=abc";
});

describe("the session check", () => {
  it("resolves a signed-in author", async () => {
    api({});
    expect((await requireAuth()).organization.name).toBe("Academy");
  });

  it.each([
    ["a 401", () => new Response(null, { status: 401 })],
    ["an empty session", () => Response.json(null)],
  ])("sends %s to the login page", async (_, answer) => {
    api({ session: answer });
    expect(await getServerSession()).toBeNull();
    await expect(requireOrgSession()).rejects.toThrow("redirect /login");
    await expect(requireAuth()).rejects.toThrow("redirect /login");
  });

  it("asks nothing for a request without a cookie", async () => {
    incoming.cookie = "";
    const fetched = api({});
    await expect(requireAuth()).rejects.toThrow("redirect /login");
    expect(fetched).not.toHaveBeenCalled();
  });

  it.each([
    [502, 502],
    [503, 503],
    [429, 429],
    [404, 502],
    [403, 502],
  ])("throws a %i as an API that could not be reached, with status %i", async (given, status) => {
    const failed = () => new Response("<html>", { status: given });
    for (const answers of [{ session: failed }, { organizations: failed }]) {
      api(answers);
      for (const check of [getServerSession, requireOrgSession, requireAuth]) {
        await expect(check()).rejects.toMatchObject({ message: UNREACHABLE, status });
      }
    }
  });

  it("throws a lost connection the same way", async () => {
    api({
      session: () => {
        throw new TypeError("fetch failed");
      },
    });
    await expect(requireOrgSession()).rejects.toMatchObject({ message: UNREACHABLE, status: 502 });
  });
});
