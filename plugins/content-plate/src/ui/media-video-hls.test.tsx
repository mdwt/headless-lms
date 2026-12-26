// @vitest-environment jsdom
import { HLSProviderLoader } from "@vidstack/react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const MANIFEST = "https://play.test/m.m3u8";
const OTHER_MANIFEST = "https://play.test/other.m3u8";
const FILE = "https://play.test/v.mp4";

const loaded: string[] = [];
let arrivals: (() => Promise<void>)[] = [];
let loaderCalls = 0;

let engines: Hls[] = [];

class Hls {
  static Events = {};
  static DefaultConfig = { maxMaxBufferLength: 600 };
  static isSupported = () => true;
  readonly config: { maxMaxBufferLength: number };
  constructor(config: Partial<Hls["config"]>) {
    this.config = { ...Hls.DefaultConfig, ...config };
    engines.push(this);
  }
  on() {}
  attachMedia(video: HTMLVideoElement) {
    video.setAttribute("src", "blob:media-source");
  }
  loadSource(src: string) {
    loaded.push(src);
  }
  destroy() {}
}

class Cue {
  constructor(
    readonly startTime: number,
    readonly endTime: number,
    readonly text: string,
  ) {}
}

const observers = new Set<Observer>();
let isInView = true;
let frames: number[] = [];

class Observer {
  private readonly targets = new Set<Element>();
  constructor(private readonly callback: (entries: unknown[], observer: unknown) => void) {
    observers.add(this);
  }
  observe(target: Element) {
    this.targets.add(target);
    this.report();
  }
  report() {
    for (const target of this.targets) {
      this.callback([{ isIntersecting: isInView, target }], this);
    }
  }
  unobserve(target: Element) {
    this.targets.delete(target);
  }
  disconnect() {
    this.targets.clear();
  }
}

function browserThatPlaysHls(container: HTMLElement) {
  const loads: string[] = [];
  const observer = new MutationObserver(() => {
    for (const source of container.querySelectorAll("video > source")) {
      setTimeout(() => {
        const video = source.parentElement;
        const src = source.getAttribute("src") ?? "";
        if (video && !video.hasAttribute("src") && !loads.includes(src)) loads.push(src);
      });
    }
  });
  observer.observe(container, { childList: true, subtree: true });
  return { loads, stop: () => observer.disconnect() };
}

function wait(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function offline() {
  throw new Error("offline");
}

describe("an HLS video", () => {
  let container: HTMLElement;
  let root: Root;
  let browser: ReturnType<typeof browserThatPlaysHls>;

  beforeEach(() => {
    vi.resetModules();
    loaded.length = 0;
    engines = [];
    arrivals = [];
    loaderCalls = 0;
    isInView = true;
    observers.clear();
    frames = [];
    vi.doMock("./media-playback", async (importOriginal) => ({
      ...(await importOriginal<typeof import("./media-playback")>()),
      loadHlsLibrary: async () => {
        loaderCalls += 1;
        await arrivals.shift()?.();
        return Hls;
      },
    }));
    HLSProviderLoader.supported = true;
    vi.stubGlobal("MediaSource", { isTypeSupported: () => true });
    vi.stubGlobal("IntersectionObserver", Observer);
    vi.stubGlobal("ResizeObserver", Observer);
    vi.stubGlobal("VTTCue", Cue);
    const drawFrame = window.requestAnimationFrame;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      const frame = drawFrame(callback);
      frames.push(frame);
      return frame;
    });
    vi.stubGlobal("matchMedia", () => ({
      addEventListener() {},
      matches: false,
      removeEventListener() {},
    }));
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("maybe");
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    browser = browserThatPlaysHls(container);
  });

  afterEach(async () => {
    browser.stop();
    for (const frame of frames) cancelAnimationFrame(frame);
    vi.stubGlobal("requestAnimationFrame", () => 0);
    root.unmount();
    await wait(0);
    container.remove();
    vi.unstubAllGlobals();
  });

  it("is loaded by hls.js alone, however late hls.js arrives", async () => {
    arrivals = [() => wait(150)];
    const { MediaVideoPlayer } = await import("./media-video-player");

    root.render(<MediaVideoPlayer assetId="asset_1" delivery="hls" url={MANIFEST} />);
    await vi.waitFor(() => expect(loaded).toEqual([MANIFEST]));
    await wait(0);

    expect(container.querySelector("video")?.getAttribute("src")).toBe("blob:media-source");
    expect(browser.loads).toEqual([]);
  });

  it("keeps the shape and the width of a video until the video has its own", async () => {
    let arrive = () => {};
    arrivals = [
      () =>
        new Promise((resolve) => {
          arrive = resolve;
        }),
    ];
    const { MediaVideoPlayer } = await import("./media-video-player");

    root.render(<MediaVideoPlayer assetId="asset_1" delivery="hls" url={MANIFEST} />);
    await vi.waitFor(() => expect(loaderCalls).toBe(1));

    const player = container.querySelector("[data-media-player]");
    expect(container.querySelector("video")).toBeNull();
    expect(player?.getAttribute("data-view-type")).toBe("video");
    expect(player?.classList.contains("w-screen!")).toBe(true);

    arrive();
    await vi.waitFor(() => expect(loaded).toEqual([MANIFEST]));
    expect(player?.classList.contains("w-screen!")).toBe(true);
    const video = container.querySelector("video");
    video?.dispatchEvent(new Event("loadstart"));
    video?.dispatchEvent(new Event("loadedmetadata"));
    await vi.waitFor(() => expect(player?.classList.contains("w-screen!")).toBe(false));
  });

  it("loads little of the video before Play, and buffers ahead from then on", async () => {
    const { MediaVideoPlayer } = await import("./media-video-player");
    root.render(<MediaVideoPlayer assetId="asset_1" delivery="hls" url={MANIFEST} />);
    await vi.waitFor(() => expect(loaded).toEqual([MANIFEST]));
    const [engine] = engines;
    expect(engine?.config.maxMaxBufferLength).toBe(1);

    const video = container.querySelector("video");
    video?.dispatchEvent(new Event("loadstart"));
    video?.dispatchEvent(new Event("canplay"));
    await wait(0);
    expect(engine?.config.maxMaxBufferLength).toBe(1);
    video?.dispatchEvent(new Event("play"));
    await vi.waitFor(() => expect(engine?.config.maxMaxBufferLength).toBe(600));
  });

  it("calls the loader of hls.js when it comes into view, not before", async () => {
    isInView = false;
    const { MediaVideoPlayer } = await import("./media-video-player");

    root.render(<MediaVideoPlayer assetId="asset_1" delivery="hls" url={MANIFEST} />);
    await vi.waitFor(() => expect(container.querySelector("[data-media-player]")).not.toBeNull());
    await wait(50);
    expect(container.querySelector("[data-media-player]")).not.toBeNull();
    expect(loaderCalls).toBe(0);

    isInView = true;
    for (const observer of observers) observer.report();
    await vi.waitFor(() => expect(loaded).toEqual([MANIFEST]));
    expect(loaderCalls).toBe(1);
  });

  it("says that it could not be loaded when hls.js does not arrive", async () => {
    arrivals = [offline];
    const { MediaVideoPlayer } = await import("./media-video-player");

    root.render(<MediaVideoPlayer assetId="asset_1" delivery="hls" url={MANIFEST} />);

    await vi.waitFor(() =>
      expect(container.textContent).toContain("This video could not be loaded."),
    );
  });

  it("does not take a later file video down with it when hls.js does not arrive", async () => {
    arrivals = [offline];
    const { MediaVideoPlayer } = await import("./media-video-player");
    root.render(<MediaVideoPlayer assetId="asset_1" delivery="hls" url={MANIFEST} />);
    await vi.waitFor(() => expect(container.textContent).toContain("could not be loaded"));

    root.render(<MediaVideoPlayer assetId="asset_2" delivery="file" url={FILE} />);

    await vi.waitFor(() => expect(browser.loads).toEqual([FILE]));
    await vi.waitFor(() => expect(container.querySelector(".vds-time-slider")).not.toBeNull());
    expect(container.textContent).not.toContain("could not be loaded");
  });

  it.each([
    ["another video", "asset_2", OTHER_MANIFEST],
    ["a fresh link to the same video", "asset_1", `${MANIFEST}?fresh`],
  ])("calls the loader of hls.js again for %s after it failed", async (_, assetId, url) => {
    arrivals = [offline];
    const { MediaVideoPlayer } = await import("./media-video-player");
    root.render(<MediaVideoPlayer assetId="asset_1" delivery="hls" url={MANIFEST} />);
    await vi.waitFor(() => expect(container.textContent).toContain("could not be loaded"));

    root.render(<MediaVideoPlayer assetId={assetId} delivery="hls" url={url} />);

    await vi.waitFor(() => expect(loaded).toEqual([url]));
    expect(loaderCalls).toBe(2);
    expect(container.querySelector("[data-media-player] video")).not.toBeNull();
    expect(container.textContent).not.toContain("could not be loaded");
  });

  it("gives its place to a file video", async () => {
    const { MediaVideoPlayer } = await import("./media-video-player");
    root.render(<MediaVideoPlayer assetId="asset_1" delivery="hls" url={MANIFEST} />);
    await vi.waitFor(() => expect(loaded).toEqual([MANIFEST]));

    root.render(<MediaVideoPlayer assetId="asset_2" delivery="file" url={FILE} />);

    await vi.waitFor(() => expect(browser.loads).toEqual([FILE]));
    await vi.waitFor(() => expect(container.querySelector(".vds-time-slider")).not.toBeNull());
  });

  it("resumes at its own position after another video", async () => {
    const { MediaProvider } = await import("../media");
    const { MediaVideoPlayer } = await import("./media-video-player");
    const saved: Record<string, number> = { asset_1: 4, asset_2: 6 };
    const watch = async (assetId: string, url: string) => {
      root.render(
        <MediaProvider startPosition={(id) => saved[id]}>
          <MediaVideoPlayer assetId={assetId} delivery="hls" url={url} />
        </MediaProvider>,
      );
      await vi.waitFor(() => expect(loaded).toContain(url));
      const video = container.querySelector("video") as HTMLVideoElement;
      video.dispatchEvent(new Event("loadstart"));
      video.dispatchEvent(new Event("canplay"));
      return video;
    };

    const first = await watch("asset_1", MANIFEST);
    await vi.waitFor(() => expect(first.currentTime).toBe(4));
    const second = await watch("asset_2", OTHER_MANIFEST);
    await vi.waitFor(() => expect(second.currentTime).toBe(6));
  });

  it("goes to the browser's own engine where there are no Media Source Extensions", async () => {
    HLSProviderLoader.supported = false;
    vi.stubGlobal("MediaSource", undefined);
    const { MediaVideoPlayer } = await import("./media-video-player");

    root.render(<MediaVideoPlayer assetId="asset_1" delivery="hls" url={MANIFEST} />);

    await vi.waitFor(() => expect(browser.loads).toEqual([MANIFEST]));
    expect(container.querySelector("[data-media-player] video")).not.toBeNull();
    expect(loaderCalls).toBe(0);
  });
});
