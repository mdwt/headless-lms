import { redirect } from "next/navigation";
import { describe, expect, it, vi } from "vitest";

import type { Asset } from "@/lib/api/types";

import { checkAgain } from "./check-again";

const asset = (status: Asset["status"]) => ({ id: "ast_1", status }) as Asset;
const unreachable = "We couldn't reach the server. Try again in a moment.";

describe("checkAgain", () => {
  it.each(["processing", "ready", "failed"] as const)("hands back a %s asset", async (status) => {
    const confirm = vi.fn(async () => asset(status));
    expect(await checkAgain("ast_1", confirm)).toEqual({ asset: asset(status), note: null });
    expect(confirm.mock.calls).toEqual([["ast_1"]]);
  });

  it("says that the file has not arrived when it is still pending", async () => {
    expect(await checkAgain("ast_1", async () => asset("pending"))).toEqual({
      asset: asset("pending"),
      note: "Checked just now. The file has not arrived yet.",
    });
  });

  it.each([
    ["is lost", async () => Promise.reject(new TypeError("Failed to fetch")), unreachable],
    ["meets a 502", async () => ({ refused: "Bad gateway", status: 502 }), unreachable],
    ["meets a 429", async () => ({ refused: "Too many requests", status: 429 }), unreachable],
    [
      "meets a 404",
      async () => ({ refused: "Asset not found", status: 404 }),
      "This file is no longer in the library.",
    ],
    ["is refused", async () => ({ refused: "Wrong type", status: 400 }), "Wrong type"],
  ])("says so when the check %s", async (_, confirm, note) => {
    expect(await checkAgain("ast_1", confirm)).toEqual({ asset: null, note });
  });

  it("lets the redirect of a signed-out author through", async () => {
    const toLogin = async () => redirect("/login");
    await expect(checkAgain("ast_1", toLogin)).rejects.toThrow("NEXT_REDIRECT");
  });
});
