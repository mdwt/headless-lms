// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import type { Asset } from "@/lib/api/types";

const listAssetsAction = vi.hoisted(() => vi.fn());
vi.mock("../actions", () => ({ listAssetsAction }));

import { AssetPickerDialog } from "./asset-picker-dialog";

const clip = (patch: Partial<Asset>) =>
  ({
    id: "ast_1",
    kind: "video",
    contentType: "video/mp4",
    filename: "clip.mp4",
    size: 5,
    status: "processing",
    processingPercent: null,
    delivery: "hls",
    url: null,
    updatedAt: "2026-01-01",
    ...patch,
  }) as Asset;
const page = (...rows: Asset[]) => ({ rows, total: rows.length, page: 1, pageSize: 20 });
const ready = clip({ status: "ready", url: "https://play.test/m.m3u8", updatedAt: "2026-01-02" });

let root: Root;

async function render(open: boolean) {
  await act(async () => {
    root.render(
      <TooltipProvider>
        <AssetPickerDialog open={open} kind="video" onOpenChange={() => {}} onSelect={() => {}} />
      </TooltipProvider>,
    );
  });
}

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const card = () => document.querySelector<HTMLButtonElement>('[aria-label="Select clip.mp4"]')!;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  listAssetsAction.mockReset();
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the library picker while a video is processing", () => {
  it("asks again after 5 and 10 seconds, and lets the video be chosen once it is ready", async () => {
    listAssetsAction
      .mockResolvedValueOnce(page(clip({})))
      .mockResolvedValueOnce(page(clip({ processingPercent: 40 })))
      .mockResolvedValueOnce(page(ready));
    await render(true);
    await pass(0);
    expect(card().disabled).toBe(true);

    await pass(5000);
    expect(document.body.textContent).toContain("Processing… 40%");
    await pass(9999);
    expect(card().disabled).toBe(true);
    await pass(1);
    expect(card().disabled).toBe(false);
    expect(new Set(listAssetsAction.mock.calls.map((call) => JSON.stringify(call))).size).toBe(1);

    await pass(60_000);
    expect(listAssetsAction).toHaveBeenCalledTimes(3);
  });

  it("lets a caller that takes processing videos choose one at once", async () => {
    listAssetsAction.mockResolvedValue(page(clip({}), clip({ id: "ast_2", status: "failed" })));
    const onSelect = vi.fn();
    await act(async () =>
      root.render(
        <TooltipProvider>
          <AssetPickerDialog
            open
            kind="video"
            takesProcessing
            onOpenChange={() => {}}
            onSelect={onSelect}
          />
        </TooltipProvider>,
      ),
    );
    await pass(0);
    const cards = document.querySelectorAll<HTMLButtonElement>('[aria-label="Select clip.mp4"]');

    expect([...cards].map((found) => found.disabled)).toEqual([false, true]);
    await act(async () => cards[0]!.click());
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "ast_1" }));
  });

  it("keeps its rows through an answer that is lost, and goes on", async () => {
    listAssetsAction
      .mockResolvedValueOnce(page(clip({})))
      .mockResolvedValueOnce({ refused: "Bad gateway", status: 502 })
      .mockResolvedValueOnce(page(ready));
    await render(true);
    await pass(5000);
    expect(card().disabled).toBe(true);
    await pass(10_000);
    expect(card().disabled).toBe(false);
  });

  it("stops when it is closed", async () => {
    listAssetsAction.mockResolvedValue(page(clip({})));
    await render(true);
    await pass(5000);
    expect(listAssetsAction).toHaveBeenCalledTimes(2);
    await render(false);
    await pass(60_000);
    expect(listAssetsAction).toHaveBeenCalledTimes(2);
  });

  it("does not ask again when nothing is processing", async () => {
    listAssetsAction.mockResolvedValue(page(ready));
    await render(true);
    await pass(60_000);
    expect(listAssetsAction).toHaveBeenCalledTimes(1);
  });
});
