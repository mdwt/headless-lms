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

class Hls {
  static Events = {};
  static isSupported = () => true;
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

describe("the preview of an HLS video", () => {
  let container: HTMLElement;
  let root: Root;
  let browser: ReturnType<typeof browserThatPlaysHls>;

  beforeEach(() => {
    vi.resetModules();
    loaded.length = 0;
    arrivals = [];
    loaderCalls = 0;
    isInView = true;
    observers.clear();
    frames = [];
    vi.doMock("./hls-library", () => ({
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
    const { VideoPlayer } = await import("./video-player");

    root.render(
      <VideoPlayer contentType="video/mp4" delivery="hls" title="Lesson" url={MANIFEST} />,
    );
    await vi.waitFor(() => expect(loaded).toEqual([MANIFEST]));
    await wait(0);

    expect(container.querySelector("video")?.getAttribute("src")).toBe("blob:media-source");
    expect(browser.loads).toEqual([]);
  });

  it("keeps the shape of a video while it waits for hls.js", async () => {
    arrivals = [() => new Promise(() => {})];
    const { VideoPlayer } = await import("./video-player");

    root.render(
      <VideoPlayer contentType="video/mp4" delivery="hls" title="Lesson" url={MANIFEST} />,
    );
    await vi.waitFor(() => expect(loaderCalls).toBe(1));

    expect(container.querySelector("video")).toBeNull();
    expect(container.querySelector("[data-media-player][data-view-type=video]")).not.toBeNull();
  });

  it("calls the loader of hls.js when it comes into view, not before", async () => {
    isInView = false;
    const { VideoPlayer } = await import("./video-player");

    root.render(
      <VideoPlayer contentType="video/mp4" delivery="hls" title="Lesson" url={MANIFEST} />,
    );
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
    const { VideoPlayer } = await import("./video-player");

    root.render(
      <VideoPlayer contentType="video/mp4" delivery="hls" title="Lesson" url={MANIFEST} />,
    );

    await vi.waitFor(() =>
      expect(container.textContent).toContain("This video could not be loaded."),
    );
  });

  it("does not take a later file video down with it when hls.js does not arrive", async () => {
    arrivals = [offline];
    const { VideoPlayer } = await import("./video-player");
    root.render(
      <VideoPlayer contentType="video/mp4" delivery="hls" title="Lesson" url={MANIFEST} />,
    );
    await vi.waitFor(() => expect(container.textContent).toContain("could not be loaded"));

    root.render(<VideoPlayer contentType="video/mp4" delivery="file" title="Lesson" url={FILE} />);

    await vi.waitFor(() => expect(browser.loads).toEqual([FILE]));
    await vi.waitFor(() => expect(container.querySelector(".vds-time-slider")).not.toBeNull());
    expect(container.textContent).not.toContain("could not be loaded");
  });

  it.each([
    ["another video", OTHER_MANIFEST],
    ["a fresh link to the same video", `${MANIFEST}?fresh`],
  ])("calls the loader of hls.js again for %s after it failed", async (_, url) => {
    arrivals = [offline];
    const { VideoPlayer } = await import("./video-player");
    root.render(
      <VideoPlayer contentType="video/mp4" delivery="hls" title="Lesson" url={MANIFEST} />,
    );
    await vi.waitFor(() => expect(container.textContent).toContain("could not be loaded"));

    root.render(<VideoPlayer contentType="video/mp4" delivery="hls" title="Lesson" url={url} />);

    await vi.waitFor(() => expect(loaded).toEqual([url]));
    expect(loaderCalls).toBe(2);
    expect(container.querySelector("[data-media-player] video")).not.toBeNull();
    expect(container.textContent).not.toContain("could not be loaded");
  });

  it("goes to the browser's own engine where there are no Media Source Extensions", async () => {
    HLSProviderLoader.supported = false;
    vi.stubGlobal("MediaSource", undefined);
    const { VideoPlayer } = await import("./video-player");

    root.render(
      <VideoPlayer contentType="video/mp4" delivery="hls" title="Lesson" url={MANIFEST} />,
    );

    await vi.waitFor(() => expect(browser.loads).toEqual([MANIFEST]));
    expect(container.querySelector("[data-media-player] video")).not.toBeNull();
    expect(loaderCalls).toBe(0);
  });
});
