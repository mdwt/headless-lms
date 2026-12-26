import { beforeEach, describe, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({ acceptInvite: vi.fn() }));

vi.mock("next/navigation", () => ({
  unstable_rethrow: (error: unknown) => {
    if (error instanceof Error && error.message === "NEXT_REDIRECT") throw error;
  },
}));
vi.mock("@headless-lms/sdk", () => ({ People: sdk }));
vi.mock("@/components/welcome/messages", () => import("../../components/welcome/messages"));
vi.mock("@/lib/api/server-call", () => ({ authHeaders: async () => ({ headers: {} }) }));
vi.mock("@/lib/api/shared", () => import("../../lib/api/shared"));

import { SETUP_UNFINISHED } from "../../components/welcome/messages";
import { ApiError } from "../../lib/api/shared";
import { acceptInvite } from "./actions";

beforeEach(() => {
  sdk.acceptInvite.mockReset();
});

describe("acceptInvite", () => {
  it("gives null once the invitation is accepted", async () => {
    sdk.acceptInvite.mockResolvedValue({});
    expect(await acceptInvite("tok")).toBeNull();
  });

  it.each([
    ["an API that did not answer", new ApiError(500, "fetch failed"), SETUP_UNFINISHED],
    ["a failure of the app itself", new TypeError("x is undefined"), SETUP_UNFINISHED],
    [
      "an invitation that is no longer open",
      new ApiError(400, "No"),
      "This invitation is no longer valid. Ask your course admin for a new one.",
    ],
    ["another refusal", new ApiError(403, "Not for this address"), "Not for this address"],
  ])("gives a message for %s", async (_, failure, error) => {
    sdk.acceptInvite.mockRejectedValue(failure);
    expect(await acceptInvite("tok")).toEqual({ error });
  });

  it("lets the redirect of a refused session through", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    sdk.acceptInvite.mockRejectedValue(redirect);
    await expect(acceptInvite("tok")).rejects.toBe(redirect);
  });
});
