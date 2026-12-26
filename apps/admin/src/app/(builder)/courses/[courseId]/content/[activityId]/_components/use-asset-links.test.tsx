// @vitest-environment jsdom
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { UploadedEditorFile } from "@headless-lms/editor";

import type { Activity } from "@/lib/api/types";

const getAssetAction = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ unstable_rethrow: () => undefined }));
vi.mock("@/app/(dashboard)/media/actions", () => ({ getAssetAction }));

import { useAssetLinks } from "./use-asset-links";

const PROCESSING = { status: "processing", url: null, delivery: null } as const;
const file = (assetId: string, patch: object = PROCESSING) => ({ assetId, ...patch });
const answer = (id: string, patch: object) => ({
  id,
  ...PROCESSING,
  processingPercent: null,
  failureReason: null,
  ...patch,
});
const READY = { status: "ready", url: "https://play.test/m.m3u8", delivery: "hls" };

let root: Root;
let hook: ReturnType<typeof useAssetLinks>;

function Probe({ files, onLinks }: { files: object[]; onLinks: (links: typeof hook) => void }) {
  const links = useAssetLinks({ files } as unknown as Activity);
  useEffect(() => {
    onLinks(links);
  });
  return null;
}

const show = (...files: object[]) =>
  act(async () => root.render(<Probe files={files} onLinks={(links) => (hook = links)} />));
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  getAssetAction.mockReset();
  root = createRoot(document.createElement("div"));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("useAssetLinks", () => {
  it("follows a processing video of the lesson until it is ready, and then stops", async () => {
    getAssetAction
      .mockResolvedValueOnce(answer("ast_1", { processingPercent: 40 }))
      .mockResolvedValueOnce(answer("ast_1", READY));
    await show(file("ast_1"), file("ast_2", READY));

    await pass(5000);
    expect(hook.assetUrls.ast_1).toMatchObject({ status: "processing", percent: 40 });
    await pass(10_000);
    expect(hook.assetUrls.ast_1).toMatchObject(READY);
    expect(hook.assetUrls.ast_2).toEqual(READY);

    await pass(60_000);
    expect(getAssetAction.mock.calls).toEqual([["ast_1"], ["ast_1"]]);
  });

  it("follows a video that was just added, and shows why it failed", async () => {
    getAssetAction.mockResolvedValue(
      answer("ast_new", { status: "failed", failureReason: "Bad codec." }),
    );
    await show();
    const added = { id: "ast_new", ...PROCESSING } as UploadedEditorFile;
    await act(async () => expect(hook.followFile(added)).toBe(added));
    expect(hook.assetUrls.ast_new).toMatchObject(PROCESSING);

    await pass(5000);
    expect(hook.assetUrls.ast_new).toMatchObject({ status: "failed", reason: "Bad codec." });
  });

  it("asks again after a lost answer, and not after a refusal", async () => {
    getAssetAction
      .mockResolvedValueOnce({ refused: "Bad gateway", status: 502 })
      .mockResolvedValueOnce({ refused: "Not found", status: 404 });
    await show(file("ast_1"));

    await pass(60_000);
    expect(getAssetAction).toHaveBeenCalledTimes(2);
    expect(hook.assetUrls.ast_1).toEqual(PROCESSING);
  });

  it("asks for nothing when every video is ready", async () => {
    await show(file("ast_1", READY));
    await pass(60_000);
    expect(getAssetAction).not.toHaveBeenCalled();
  });
});
