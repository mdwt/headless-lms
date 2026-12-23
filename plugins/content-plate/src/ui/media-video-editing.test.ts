import { createPlateEditor } from "platejs/react";
import { describe, expect, it, vi } from "vitest";

import { MediaKit } from "../editor/plugins/media-kit";
import { deleteVideoBlock, pasteAtVideoBlock } from "./media-video-editing";

vi.mock("react-tweet", () => ({ Tweet: () => null }));

const clip = new File(["x"], "clip.mp4", { type: "video/mp4" });
const clipboard = (files: File[], types = files.length ? ["Files"] : ["text/plain"]) =>
  ({ files, types }) as unknown as DataTransfer;

const text = (value: string) => ({ type: "p", children: [{ text: value }] });
const video = () => ({ type: "video", assetId: "asset_1", children: [{ text: "" }] });

function editorWith(value: ReturnType<typeof text>[]) {
  const editor = createPlateEditor({ plugins: MediaKit, value });
  editor.tf.focus = vi.fn();
  return editor;
}

const types = (editor: ReturnType<typeof editorWith>) => editor.children.map((node) => node.type);

describe("deleteVideoBlock", () => {
  it.each(["Backspace", "Delete"])(
    "removes only the video on %s and returns to the text",
    (key) => {
      const editor = editorWith([text("before"), video(), text("after")]);

      expect(deleteVideoBlock(editor, editor.children[1], key)).toBe(true);

      expect(types(editor)).toEqual(["p", "p"]);
      expect(editor.api.string([])).toBe("beforeafter");
      expect(editor.selection).not.toBeNull();
      expect(editor.tf.focus).toHaveBeenCalled();
    },
  );

  it("leaves a paragraph when the video was the only block", () => {
    const editor = editorWith([video()]);

    deleteVideoBlock(editor, editor.children[0], "Backspace");

    expect(types(editor)).toEqual(["p"]);
    expect(editor.selection).not.toBeNull();
  });

  it("leaves the player its own keys", () => {
    const editor = editorWith([video(), text("after")]);

    expect(deleteVideoBlock(editor, editor.children[0], " ")).toBe(false);
    expect(deleteVideoBlock(editor, editor.children[0], "ArrowRight")).toBe(false);

    expect(types(editor)).toEqual(["video", "p"]);
    expect(editor.tf.focus).not.toHaveBeenCalled();
  });
});

describe("pasteAtVideoBlock", () => {
  it("adds a pasted file after the video and keeps the video", () => {
    const editor = editorWith([text("before"), video(), text("after")]);

    pasteAtVideoBlock(editor, editor.children[1], clipboard([clip]));

    expect(types(editor)).toEqual(["p", "video", "placeholder", "p"]);
    expect(editor.tf.focus).toHaveBeenCalled();
  });

  it("hands anything but files to the editor with the video selected", () => {
    const editor = editorWith([text("before"), video(), text("after")]);
    const insertData = vi.fn();
    editor.tf.insertData = insertData;
    const data = clipboard([]);

    pasteAtVideoBlock(editor, editor.children[1], data);

    expect(insertData).toHaveBeenCalledWith(data);
    expect(editor.selection?.anchor.path).toEqual([1, 0]);
  });
});
