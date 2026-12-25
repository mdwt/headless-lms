import { describe, expect, it, vi } from "vitest";

import { FAILURE_TEXT, failureEvents, type Failure } from "./video-failure";

const UNSUPPORTED =
  "This browser cannot play this video. Open the page in a current version of Chrome, Edge, Firefox or Safari.";
const FAILED = "This video could not be loaded. Reload the page to try again.";

function shown(player: { src: string; type?: string }) {
  const texts: string[] = [];
  const fail = vi.fn((kind: Failure) => texts.push(FAILURE_TEXT[kind]));
  const instance = {
    state: { source: { src: player.src } },
    provider: { type: player.type ?? "video" },
  };
  const events = failureEvents(fail);
  return {
    onHlsUnsupported: events.onHlsUnsupported,
    onError: () => events.onError(instance),
    onErrorCapture: (target: unknown) => events.onErrorCapture(instance, target as EventTarget),
    texts,
  };
}

describe("the asset player's message", () => {
  it("says that the browser cannot play the video when it takes no source or no HLS", () => {
    const { texts, ...events } = shown({ src: "" });
    events.onError();
    events.onHlsUnsupported();
    expect(texts).toEqual([UNSUPPORTED, UNSUPPORTED]);
  });

  it("says that the video could not be loaded when its link fails", () => {
    const { texts, ...events } = shown({ src: "https://play.test/v.mp4" });
    events.onError();
    expect(texts).toEqual([FAILED]);
  });

  it("listens to a source element only while the browser plays the file itself", () => {
    class Source {}
    vi.stubGlobal("HTMLSourceElement", Source);
    const file = shown({ src: "https://play.test/v.mp4" });
    file.onErrorCapture(new Source());
    file.onErrorCapture({});
    expect(file.texts).toEqual([FAILED]);

    const hls = shown({ src: "https://play.test/m.m3u8", type: "hls" });
    hls.onErrorCapture(new Source());
    expect(hls.texts).toEqual([]);
  });
});
