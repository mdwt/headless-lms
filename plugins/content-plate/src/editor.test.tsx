// @vitest-environment jsdom
import type { AssetUrls } from "@headless-lms/editor";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react-tweet", () => ({ Tweet: () => null }));
vi.mock("react-lite-youtube-embed", () => ({ default: () => null }));
vi.mock("react-player", () => ({ default: () => null }));
vi.mock("./ui/media-video-player", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ui/media-video-player")>()),
  MediaVideoPlayer: ({ url, delivery }: { url?: string; delivery?: string }) => (
    <div data-delivery={delivery} data-player={url} />
  ),
}));

import { Editor } from "./editor";

const VIDEO = [{ type: "video", assetId: "ast_1", isUpload: true, children: [{ text: "" }] }];
const READY = { status: "ready", url: "https://play.test/m.m3u8", delivery: "hls" } as const;
const PROCESSING = { status: "processing", url: null, delivery: null } as const;

let root: Root;
let container: HTMLElement;
const onChange = vi.fn();

async function show(assetUrls: AssetUrls) {
  await act(async () =>
    root.render(
      <Editor
        assetUrls={assetUrls}
        initialConfig={VIDEO}
        onChange={onChange}
        onSave={async () => {}}
      />,
    ),
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  onChange.mockClear();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("a video that is processing in the editor", () => {
  it("shows how far it is and that the lesson can be saved", async () => {
    await show({ ast_1: { ...PROCESSING, percent: 40 } });

    expect(container.textContent).toContain("Processing 40%");
    expect(container.textContent).toContain("You can save the lesson now.");
  });

  it("plays when the host serves its link, without reporting an edit", async () => {
    await show({ ast_1: PROCESSING });
    onChange.mockClear();
    await show({ ast_1: READY });

    const player = container.querySelector("[data-player]");
    expect(player?.getAttribute("data-player")).toBe(READY.url);
    expect(player?.getAttribute("data-delivery")).toBe("hls");
    expect(container.textContent).not.toContain("Processing");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("tells the author why it failed and what to do", async () => {
    await show({ ast_1: PROCESSING });
    await show({ ast_1: { status: "failed", url: null, delivery: null, reason: "Bad codec." } });

    expect(container.textContent).toContain("Bad codec.");
    expect(container.textContent).toContain("Delete this block and add the video again.");
  });
});
