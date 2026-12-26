import { describe, expect, it } from "vitest";

import {
  SECONDS_BUFFERED_BEFORE_PLAY,
  bufferAhead,
  configureHls,
  consumeSeekSuppression,
  createResumeState,
  loadHlsLibrary,
  resumeTarget,
  videoMimeType,
  videoSource,
} from "./media-playback";

describe("resume choreography", () => {
  it("fresh load with a saved position seeks there and suppresses the seek report", () => {
    const { target, next } = resumeTarget(createResumeState(), 612, 1475);
    expect(target).toBe(612);
    expect(next.resumed).toBe(true);
    const seek = consumeSeekSuppression(next);
    expect(seek.report).toBe(false);
    expect(consumeSeekSuppression(seek.next).report).toBe(true); // user seeks still report
  });

  it("no saved position: no seek, no suppression", () => {
    const { target, next } = resumeTarget(createResumeState(), undefined, 90);
    expect(target).toBeNull();
    expect(consumeSeekSuppression(next).report).toBe(true);
  });

  it("a finished video restarts from the top", () => {
    const { target } = resumeTarget(createResumeState(), 89.6, 90);
    expect(target).toBeNull();
  });

  it("lesson revisits after the first load do not re-consult the saved position", () => {
    const st = resumeTarget(createResumeState(), 612, 1475).next;
    const { target } = resumeTarget(st, 612, 1475);
    expect(target).toBeNull();
  });

  it("resumes an hls source at the saved position and reports no seek for it", () => {
    const { target, next } = resumeTarget(createResumeState(), 600, 780);
    expect(target).toBe(600);
    const seek = consumeSeekSuppression(next);
    expect(seek.report).toBe(false);
    expect(consumeSeekSuppression(seek.next).report).toBe(true);
  });

  it("a finished hls video starts from the top", () => {
    expect(resumeTarget(createResumeState(), 779.5, 780).target).toBeNull();
  });
});

describe("videoSource", () => {
  const url = "https://play.test/video?sig=abc";

  it("an hls source is typed application/x-mpegurl", () => {
    expect(videoSource(url, "lesson-1.mp4", "hls")).toEqual({
      src: url,
      type: "application/x-mpegurl",
    });
  });

  it("a file source is typed from its filename", () => {
    expect(videoSource(url, "lesson-1.mov", "file").type).toBe("video/mp4");
  });

  it("a node without a delivery is a file", () => {
    expect(videoSource(url, "a.webm", undefined).type).toBe("video/webm");
  });
});

describe("configureHls", () => {
  it("gives Vidstack's hls provider the bundled hls.js itself, not a loader for it", async () => {
    const library = await loadHlsLibrary();
    const hls: { type: string; library?: unknown } = { type: "hls" };
    configureHls(hls, library);

    expect(hls.library).toBe(library);
    expect(library.isSupported).toBeTypeOf("function");
    expect(library.version).toMatch(/^1\./);
  });

  it("buffers one second until the video plays, and as far as hls.js does from then on", async () => {
    const library = await loadHlsLibrary();
    const hls = {
      type: "hls",
      config: {} as { maxMaxBufferLength?: number },
      instance: null as { config: { maxMaxBufferLength: number } } | null,
    };
    configureHls(hls, library);
    expect(hls.config).toEqual({ maxMaxBufferLength: SECONDS_BUFFERED_BEFORE_PLAY });

    bufferAhead(hls, library);
    hls.instance = new library(hls.config);
    expect(hls.instance.config.maxMaxBufferLength).toBe(SECONDS_BUFFERED_BEFORE_PLAY);
    bufferAhead(hls, library);
    expect(hls.instance.config.maxMaxBufferLength).toBe(library.DefaultConfig.maxMaxBufferLength);

    hls.instance.config.maxMaxBufferLength = 60;
    bufferAhead(hls, library);
    expect(hls.instance.config.maxMaxBufferLength).toBe(60);
  });

  it("leaves other providers alone", async () => {
    const library = await loadHlsLibrary();
    const video: { type: string; library?: unknown } = { type: "video" };
    configureHls(video, library);
    configureHls(null, library);
    bufferAhead(video, library);

    expect(video).toEqual({ type: "video" });
  });
});

describe("videoMimeType", () => {
  it("derives the type from the stored filename", () => {
    expect(videoMimeType("clip.webm")).toBe("video/webm");
    expect(videoMimeType("clip.OGV")).toBe("video/ogg");
    expect(videoMimeType("clip.mp4")).toBe("video/mp4");
  });

  it("defaults to mp4 when the name is absent or unknown", () => {
    expect(videoMimeType(undefined)).toBe("video/mp4");
    expect(videoMimeType("clip.xyz")).toBe("video/mp4");
  });
});
