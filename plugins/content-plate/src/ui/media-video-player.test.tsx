import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MediaVideoPlayer, VideoProblem, videoProblem } from "./media-video-player";

describe("videoProblem", () => {
  const url = "https://play.test/m.m3u8";

  it("is missing when the asset has no link", () => {
    expect(videoProblem(undefined, null)).toBe("missing");
  });

  it("is processing only while there is no link", () => {
    expect(videoProblem(undefined, null, "processing")).toBe("processing");
    expect(videoProblem(url, null, "processing")).toBeNull();
    expect(videoProblem(undefined, null, "failed")).toBe("missing");
  });

  it("is the failure of the current link", () => {
    expect(videoProblem(url, { url, problem: "failed" })).toBe("failed");
    expect(videoProblem(url, { url, problem: "unsupported" })).toBe("unsupported");
  });

  it("clears when the host serves a new link", () => {
    expect(videoProblem(`${url}?fresh`, { url, problem: "failed" })).toBeNull();
    expect(videoProblem(url, null)).toBeNull();
  });
});

describe("MediaVideoPlayer", () => {
  it("shows a named message in place of a video without a link", () => {
    const html = renderToString(<MediaVideoPlayer assetId="asset_1" />);

    expect(html).toContain('aria-label="Video"');
    expect(html).toContain("This video is not available.");
    expect(html).not.toContain("data-media-player");
  });

  it("says in plain words that the browser cannot play the video", () => {
    const html = renderToString(<VideoProblem problem="unsupported" />);

    expect(html).toContain("This browser cannot play this video.");
    expect(html).toContain('role="alert"');
  });

  it("leaves an HLS video to the browser, which alone knows whether it can play it", () => {
    const hls = renderToString(
      <MediaVideoPlayer assetId="asset_1" delivery="hls" url="https://play.test/m.m3u8" />,
    );
    expect(hls).toContain("vds-video-layout");
    expect(hls).not.toContain("<video");

    const file = renderToString(
      <MediaVideoPlayer assetId="asset_1" delivery="file" url="https://play.test/v.mp4" />,
    );
    expect(file).toContain("<video");
  });
});
