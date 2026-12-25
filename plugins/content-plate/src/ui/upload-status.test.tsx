import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { uploadNotReady } from "../lib/upload-not-ready";
import { UploadAnnouncement, UploadStatus } from "./upload-status";

const upload = {
  error: null,
  notReady: null,
  isUploading: true,
  processingPercent: null,
  stage: "uploading" as const,
};
const file = { name: "lesson-1.mp4", size: 2_500_000 };

const text = (html: string) => html.replaceAll("<!-- -->", "").replaceAll("&#x27;", "'");
const status = (props: object) =>
  text(
    renderToString(
      <UploadStatus
        file={file}
        idle="Add a video"
        progress={42}
        upload={{ ...upload, ...props }}
      />,
    ),
  );
const announced = (props: object) =>
  text(renderToString(<UploadAnnouncement file={file} upload={{ ...upload, ...props }} />));

describe("UploadStatus", () => {
  it("invites an upload when nothing has started", () => {
    expect(status({ isUploading: false })).toContain("Add a video");
  });

  it("shows the upload percent, then Processing with a percent when there is one", () => {
    expect(status({})).toContain("42%");
    expect(status({ stage: "processing" })).toContain("Processing<");
    expect(status({ stage: "processing", processingPercent: 37 })).toContain("Processing 37%");
  });

  it("keeps the reason of a failed upload in the block", () => {
    const html = status({ isUploading: false, error: "The video is too long" });

    expect(html).toContain("Couldn't upload lesson-1.mp4");
    expect(html).toContain("The video is too long");
    expect(html).not.toContain("Add a video");
  });

  it("sends the author to the library for a video that is sent and still processing", () => {
    const reason = "The video is in the library and still processing.";
    const html = status({ isUploading: false, notReady: "upload_processing", error: reason });

    expect(html).toContain("lesson-1.mp4");
    expect(html).toContain(reason);
    expect(html).toContain("Add it from the library when it is ready.");
    expect(html).not.toContain("Couldn't upload");
    expect(html).not.toContain("Choose the file again");
    expect(html).not.toContain("text-destructive");
    expect(
      announced({ isUploading: false, notReady: "upload_processing", error: reason }),
    ).toContain(`lesson-1.mp4. ${reason} Add it from the library when it is ready.`);
  });

  it("sends the author to the library for a file that is sent and not confirmed", () => {
    const reason = "The file was sent, but could not be confirmed yet.";
    const upload = { isUploading: false, notReady: "upload_unconfirmed", error: reason };

    for (const html of [status(upload), announced(upload)]) {
      expect(html).toContain("lesson-1.mp4");
      expect(html).toContain(`${reason} Check it again in the library, then add it from there.`);
      expect(html).not.toContain("Couldn't upload");
      expect(html).not.toContain("Choose the file again");
    }
  });

  it("truncates a long filename", () => {
    expect(status({})).toMatch(/class="truncate"[^>]*>lesson-1\.mp4/);
  });
});

describe("UploadAnnouncement", () => {
  it("announces each stage and not each percent", () => {
    expect(announced({ isUploading: false })).toMatch(/role="status"[^>]*><\/div>/);
    expect(announced({})).toContain("Uploading lesson-1.mp4");
    const processing = announced({ stage: "processing", processingPercent: 37 });
    expect(processing).toContain("Processing lesson-1.mp4");
    expect(processing).not.toContain("37");
    expect(announced({ isUploading: false, error: "The video is too long" })).toContain(
      "Couldn't upload lesson-1.mp4. The video is too long",
    );
  });
});

describe("uploadNotReady", () => {
  it("reads the contract's codes and no other", () => {
    const rejected = (code?: string) => Object.assign(new Error("x"), code && { code });

    expect(uploadNotReady(rejected("upload_processing"))).toBe("upload_processing");
    expect(uploadNotReady(rejected("upload_unconfirmed"))).toBe("upload_unconfirmed");
    for (const other of [rejected(), rejected("conflict"), rejected("toString"), null, "x"]) {
      expect(uploadNotReady(other)).toBeNull();
    }
  });
});
