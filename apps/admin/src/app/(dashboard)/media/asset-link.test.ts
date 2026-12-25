import { describe, expect, it, vi } from "vitest";
import { redirect } from "next/navigation";

import type { Asset } from "@/lib/api/types";

import { freshLink } from "./asset-link";

const asset = {
  id: "ast_1",
  url: "https://storage.test/show?fresh",
  downloadUrl: "https://storage.test/save?fresh",
} as Asset;

describe("freshLink", () => {
  it("reads the asset again and gives the link of that read", async () => {
    const read = vi.fn(async () => asset);
    expect(await freshLink("ast_1", "url", read)).toBe("https://storage.test/show?fresh");
    expect(await freshLink("ast_1", "downloadUrl", read)).toBe("https://storage.test/save?fresh");
    expect(read.mock.calls).toEqual([["ast_1"], ["ast_1"]]);
  });

  it("rejects with the reason when the read is refused or gives no link", async () => {
    await expect(freshLink("ast_1", "url", async () => ({ refused: "Gone" }))).rejects.toThrow(
      "Gone",
    );
    await expect(
      freshLink("ast_1", "downloadUrl", async () => ({ ...asset, downloadUrl: null })),
    ).rejects.toThrow("This file can't be opened right now.");
  });

  it("lets the redirect of a signed-out author through", async () => {
    let toLogin: unknown;
    try {
      redirect("/login");
    } catch (err) {
      toLogin = err;
    }
    await expect(freshLink("ast_1", "url", async () => Promise.reject(toLogin))).rejects.toBe(
      toLogin,
    );
  });

  it("says the server could not be reached when the read is lost", async () => {
    await expect(
      freshLink("ast_1", "url", async () => Promise.reject(new TypeError("Failed to fetch"))),
    ).rejects.toThrow("We couldn't reach the server. Try again in a moment.");
  });
});
