// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Asset } from "@/lib/api/types";

const getAssetAction = vi.hoisted(() => vi.fn());
vi.mock("../actions", () => ({
  getAssetAction,
  confirmAssetAction: vi.fn(),
  listAssetUsesAction: async () => [],
}));
vi.mock("./video-player", () => ({
  VideoPlayer: ({ url, delivery }: { url: string; delivery: string }) => (
    <div data-player={`${delivery} ${url}`} />
  ),
}));

import { AssetPreviewDialog } from "./asset-preview-dialog";

const asset = (patch: Partial<Asset> = {}) =>
  ({
    id: "ast_1",
    kind: "video",
    host: "cloudflare",
    contentType: "video/mp4",
    filename: "clip.mp4",
    size: 5,
    status: "ready",
    delivery: "hls",
    url: "https://play.test/old",
    downloadUrl: null,
    durationSeconds: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...patch,
  }) as Asset;

let root: Root;

async function show(shown: Asset, open = true) {
  await act(async () => {
    root.render(
      <AssetPreviewDialog
        asset={shown}
        wasSent={false}
        onChecked={() => {}}
        open={open}
        onOpenChange={() => {}}
      />,
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const player = () => document.querySelector("[data-player]")?.getAttribute("data-player");
const button = (name: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent === name)!;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  getAssetAction.mockReset();
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("the preview", () => {
  it("plays the link it read when it opened, and reads again at the next opening", async () => {
    getAssetAction
      .mockResolvedValueOnce(asset({ url: "https://play.test/fresh" }))
      .mockResolvedValueOnce(asset({ url: "https://play.test/fresher" }));
    await show(asset());
    await vi.waitFor(() => expect(player()).toBe("hls https://play.test/fresh"));

    await show(asset({ url: "https://play.test/polled" }));
    expect(player()).toBe("hls https://play.test/fresh");
    expect(getAssetAction.mock.calls).toEqual([["ast_1"]]);

    await show(asset(), false);
    await show(asset());
    await vi.waitFor(() => expect(player()).toBe("hls https://play.test/fresher"));
  });

  it("shows an image by the link it read", async () => {
    const image = { kind: "image", contentType: "image/png", delivery: "file" } as const;
    getAssetAction.mockResolvedValue(asset({ ...image, url: "https://show.test/fresh" }));
    await show(asset(image));
    expect(document.querySelector("img")?.src).toBe("https://show.test/fresh");
  });

  it("says why when the read gives no link", async () => {
    getAssetAction.mockResolvedValue({ refused: "Asset not found", status: 404 });
    await show(asset());
    expect(document.querySelector('[role="alert"]')?.textContent).toBe("Asset not found");
    expect(player()).toBeUndefined();
  });

  it("says why a streamed video cannot be downloaded", async () => {
    getAssetAction.mockResolvedValue(asset());
    await show(asset());
    const download = button("Download");
    expect(download.disabled).toBe(true);
    expect(document.getElementById(download.getAttribute("aria-describedby")!)?.textContent).toBe(
      "A streamed video has no file to download.",
    );
  });

  it("starts a download with the link read at the click, without a new tab", async () => {
    const file = asset({ delivery: "file", downloadUrl: "https://save.test/old" });
    getAssetAction
      .mockResolvedValueOnce(file)
      .mockResolvedValueOnce({ ...file, downloadUrl: "https://save.test/fresh" });
    await show(file);
    const open = vi.spyOn(HTMLAnchorElement.prototype, "click");
    await act(async () => button("Download").click());
    const frame = document.querySelector("iframe")!;
    expect(frame.src).toBe("https://save.test/fresh");
    expect(frame.hidden).toBe(true);
    expect(open).not.toHaveBeenCalled();
  });
});
