import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import type { UploadedFile, UploadHandler } from "../hooks/use-upload-file";
import { UploadStatus } from "../ui/upload-status";
import { IDLE_UPLOAD, runUpload, type UploadRun } from "./run-upload";

const file = new File(["x"], "clip.mp4", { type: "video/mp4" });
const uploaded = { id: "ast_1", name: "clip.mp4" } as UploadedFile;

async function run(
  handler: UploadHandler | null,
  from: UploadRun = IDLE_UPLOAD,
  signal: AbortSignal = new AbortController().signal,
) {
  let state = from;
  const seen: UploadRun[] = [];
  const callbacks = { onUploadComplete: vi.fn(), onUploadError: vi.fn() };
  const result = await runUpload(
    file,
    "video",
    handler,
    (patch) => {
      state = { ...state, ...patch };
      seen.push(state);
    },
    callbacks,
    signal,
  );
  return { result, state, seen, ...callbacks };
}

const shown = (upload: UploadRun) =>
  renderToStaticMarkup(
    createElement(UploadStatus, { file, idle: "Add a video", progress: 0, upload }),
  );

beforeEach(() => vi.clearAllMocks());

describe("runUpload", () => {
  it.each([
    ["upload_unconfirmed", "Check it again in the library, then add it from there."],
    ["upload_processing", "Add it from the library when it is ready."],
  ])("sends the author to the library on %s", async (code, hint) => {
    const rejection = Object.assign(new Error("The host has it."), { code });
    const { state, result, onUploadError } = await run(async () => Promise.reject(rejection));

    expect(result).toBeUndefined();
    expect(shown(state)).toContain(`The host has it. ${hint}`);
    expect(toast.info.mock.calls).toEqual([["The host has it."]]);
    expect(toast.error).not.toHaveBeenCalled();
    expect(onUploadError.mock.calls).toEqual([[rejection]]);
  });

  it("asks for the file again on any other error, also after an unconfirmed one", async () => {
    const first = await run(async () =>
      Promise.reject(Object.assign(new Error("Sent."), { code: "upload_unconfirmed" })),
    );
    const { state } = await run(async () => Promise.reject(new Error("No room.")), first.state);

    expect(shown(state)).toContain("Choose the file again to retry.");
    expect(toast.error.mock.calls).toEqual([["No room."]]);
  });

  it.each([
    ["rejects", () => Promise.reject(new Error("cancelled"))],
    ["resolves all the same", () => Promise.resolve(uploaded)],
  ])("says nothing about a stopped upload whose host %s", async (_, outcome) => {
    const controller = new AbortController();
    const { result, state, onUploadComplete, onUploadError } = await run(
      async (_file, { signal }) => {
        expect(signal).toBe(controller.signal);
        controller.abort();
        return outcome();
      },
      IDLE_UPLOAD,
      controller.signal,
    );

    expect(result).toBeUndefined();
    expect(state).toEqual(IDLE_UPLOAD);
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
    expect(onUploadComplete).not.toHaveBeenCalled();
    expect(onUploadError).not.toHaveBeenCalled();
  });

  it("follows the progress and the stages, and ends idle with the file", async () => {
    const { state, seen, result, onUploadComplete } = await run(async (_, opts) => {
      opts.onProgress(0.456);
      opts.onStage("processing", 40.4);
      opts.onStage("uploading");
      return uploaded;
    });

    expect(result).toBe(uploaded);
    expect(onUploadComplete.mock.calls).toEqual([[uploaded]]);
    expect(seen[0]).toMatchObject({ isUploading: true, stage: "uploading", uploadingFile: file });
    expect(seen[1]).toMatchObject({ progress: 46 });
    expect(seen[2]).toMatchObject({ stage: "processing", processingPercent: 40 });
    expect(seen[3]).toMatchObject({ stage: "uploading", processingPercent: null });
    expect(state).toMatchObject({ isUploading: false, progress: 0, uploadedFile: uploaded });
  });
});
