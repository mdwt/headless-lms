// @vitest-environment jsdom
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const MANIFEST = "https://play.test/m.m3u8";

const loaded: string[] = [];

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

class Observer {
  constructor(private readonly callback: (entries: unknown[], observer: unknown) => void) {}
  observe(target: Element) {
    this.callback([{ isIntersecting: true, target }], this);
  }
  unobserve() {}
  disconnect() {}
}

function browserThatPlaysHls(container: HTMLElement) {
  const loads: string[] = [];
  const observer = new MutationObserver(() => {
    for (const source of container.querySelectorAll("video > source")) {
      setTimeout(() => {
        const video = source.parentElement;
        if (video && !video.hasAttribute("src")) loads.push(source.getAttribute("src") ?? "");
      });
    }
  });
  observer.observe(container, { childList: true, subtree: true });
  return { loads, stop: () => observer.disconnect() };
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("an HLS video in a browser that also plays HLS by itself", () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    vi.resetModules();
    loaded.length = 0;
    vi.stubGlobal("MediaSource", { isTypeSupported: () => true });
    vi.stubGlobal("IntersectionObserver", Observer);
    vi.stubGlobal("ResizeObserver", Observer);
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
  });

  afterEach(async () => {
    root.unmount();
    await wait(0);
    container.remove();
    vi.unstubAllGlobals();
  });

  it("is loaded by hls.js alone, however late hls.js arrives", async () => {
    vi.doMock("hls.js", async () => {
      await wait(150);
      return { default: Hls };
    });
    const { MediaVideoPlayer } = await import("./media-video-player");
    const browser = browserThatPlaysHls(container);

    root.render(<MediaVideoPlayer assetId="asset_1" delivery="hls" url={MANIFEST} />);
    await vi.waitFor(() => expect(loaded).toEqual([MANIFEST]));
    await wait(0);
    browser.stop();

    expect(browser.loads).toEqual([]);
  });

  it("says that the video could not be loaded when hls.js does not arrive", async () => {
    vi.doMock("hls.js", () => {
      throw new Error("offline");
    });
    const { MediaVideoPlayer } = await import("./media-video-player");

    root.render(<MediaVideoPlayer assetId="asset_1" delivery="hls" url={MANIFEST} />);

    await vi.waitFor(() =>
      expect(container.textContent).toContain("This video could not be loaded."),
    );
  });
});
