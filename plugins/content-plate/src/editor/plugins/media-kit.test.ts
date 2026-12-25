import {
  PlaceholderPlugin,
  UploadErrorCode,
  type UploadConfig,
  validateFiles,
} from "@platejs/media/react";
import { KEYS } from "platejs";
import { createPlateEditor } from "platejs/react";
import { describe, expect, it, vi } from "vitest";

import { MediaKit } from "./media-kit";

vi.mock("react-tweet", () => ({ Tweet: () => null }));

const GB = 1024 ** 3;

function fileOf(name: string, type: string, size: number): File {
  const file = new File(["x"], name, { type });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

function list(...files: File[]): FileList {
  return files as unknown as FileList;
}

function createEditor() {
  return createPlateEditor({
    plugins: MediaKit,
    value: [{ type: "p", children: [{ text: "x" }] }],
  });
}

function insert(files: File[]) {
  const editor = createEditor();
  editor.tf.select(editor.api.end([]));
  editor.getTransforms(PlaceholderPlugin).insert.media(list(...files));
  return {
    error: editor.getOption(PlaceholderPlugin, "error"),
    media: editor.children
      .filter((node) => node.type === KEYS.placeholder)
      .map((node) => (node as { mediaType?: string }).mediaType),
  };
}

describe("upload limits", () => {
  it("lets a video of any size through Plate's validation", () => {
    const config = createEditor().getOption(PlaceholderPlugin, "uploadConfig") as UploadConfig;

    expect(() => validateFiles(list(fileOf("lecture.mp4", "video/mp4", GB)), config)).not.toThrow();
    expect(() =>
      validateFiles(list(fileOf("lecture.mov", "video/quicktime", 5000 * GB)), config),
    ).not.toThrow();
  });

  it("gives each of several videos its own block", () => {
    const videos = Array.from({ length: 8 }, (_, i) => fileOf(`${i}.mp4`, "video/mp4", GB));
    const { error, media } = insert(videos);

    expect(error).toBeNull();
    expect(media).toEqual(videos.map(() => KEYS.video));
  });

  it.each([
    ["image", "a.png", "image/png", 4, 3],
    ["audio", "a.mp3", "audio/mpeg", 8, 1],
    ["pdf", "a.pdf", "application/pdf", 4, 1],
    ["text", "a.txt", "text/plain", 1 / 16, 1],
    ["blob", "a.zip", "application/zip", 8, 1],
  ])("keeps the limits of %s files", (_kind, name, type, megabytes, count) => {
    const limit = megabytes * 1024 ** 2;
    const allowed = Array.from({ length: count }, () => fileOf(name, type, limit));

    expect(insert(allowed).error).toBeNull();
    expect(insert([fileOf(name, type, limit + 1)]).error?.code).toBe(UploadErrorCode.TOO_LARGE);
    expect(insert([...allowed, fileOf(name, type, 1)]).error?.code).toBe(
      UploadErrorCode.TOO_MANY_FILES,
    );
  });
});
