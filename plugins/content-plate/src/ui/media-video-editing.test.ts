import { createPlateEditor } from "platejs/react";
import { describe, expect, it, vi } from "vitest";

import { MediaKit } from "../editor/plugins/media-kit";
import { onVideoKeyDown, onVideoPaste } from "./media-video-editing";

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

function eventOn(target: { control?: string; outside?: boolean; fullscreen?: boolean } = {}) {
  const node = {
    closest: (selector: string) =>
      target.control && selector.split(", ").includes(target.control) ? node : null,
  };
  return {
    target: node,
    currentTarget: {
      contains: () => !target.outside,
      ownerDocument: { fullscreenElement: target.fullscreen ? {} : null },
    },
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  };
}

const press = (
  key: string,
  patch: { ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean } = {},
  target?: Parameters<typeof eventOn>[0],
) => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...patch,
  ...eventOn(target),
});

describe("onVideoKeyDown", () => {
  it.each(["Backspace", "Delete"])(
    "removes only the video on %s and returns to the text",
    (key) => {
      const editor = editorWith([text("before"), video(), text("after")]);
      const event = press(key);

      onVideoKeyDown({ editor, element: editor.children[1], readOnly: false }, event as never);

      expect(types(editor)).toEqual(["p", "p"]);
      expect(editor.api.string([])).toBe("beforeafter");
      expect(editor.selection).not.toBeNull();
      expect(editor.tf.focus).toHaveBeenCalled();
      expect(event.preventDefault).toHaveBeenCalled();
      expect(event.stopPropagation).toHaveBeenCalled();
    },
  );

  it("leaves a paragraph when the video was the only block", () => {
    const editor = editorWith([video()]);

    onVideoKeyDown(
      { editor, element: editor.children[0], readOnly: false },
      press("Backspace") as never,
    );

    expect(types(editor)).toEqual(["p"]);
    expect(editor.selection).not.toBeNull();
  });

  it.each([
    ["the player's own keys", press(" ")],
    ["a seek key", press("ArrowRight")],
    ["Ctrl", press("Backspace", { ctrlKey: true })],
    ["Cmd", press("Backspace", { metaKey: true })],
    ["Alt", press("Backspace", { altKey: true })],
    ["Shift", press("Delete", { shiftKey: true })],
    ["full screen", press("Backspace", {}, { fullscreen: true })],
    ["a button", press("Backspace", {}, { control: "button" })],
    ["a slider", press("Backspace", {}, { control: '[role="slider"]' })],
    ["a menu", press("Backspace", {}, { control: '[role="menu"]' })],
    ["a menu outside the block", press("Backspace", {}, { outside: true })],
  ])("keeps the video on %s", (_, event) => {
    const editor = editorWith([video(), text("after")]);

    onVideoKeyDown({ editor, element: editor.children[0], readOnly: false }, event as never);

    expect(types(editor)).toEqual(["video", "p"]);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(editor.tf.focus).not.toHaveBeenCalled();
  });

  it("keeps the video where the lesson is only read", () => {
    const editor = editorWith([video(), text("after")]);

    onVideoKeyDown(
      { editor, element: editor.children[0], readOnly: true },
      press("Backspace") as never,
    );

    expect(types(editor)).toEqual(["video", "p"]);
  });
});

describe("onVideoPaste", () => {
  const paste = (data: DataTransfer, target?: Parameters<typeof eventOn>[0]) => ({
    clipboardData: data,
    ...eventOn(target),
  });

  it("adds a pasted file after the video and keeps the video", () => {
    const editor = editorWith([text("before"), video(), text("after")]);
    const event = paste(clipboard([clip]));

    onVideoPaste({ editor, element: editor.children[1], readOnly: false }, event as never);

    expect(types(editor)).toEqual(["p", "video", "placeholder", "p"]);
    expect(editor.tf.focus).toHaveBeenCalled();
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it("hands anything but files to the editor with the video selected", () => {
    const editor = editorWith([text("before"), video(), text("after")]);
    const insertData = vi.fn();
    editor.tf.insertData = insertData;
    const data = clipboard([]);

    onVideoPaste({ editor, element: editor.children[1], readOnly: false }, paste(data) as never);

    expect(insertData).toHaveBeenCalledWith(data);
    expect(editor.selection?.anchor.path).toEqual([1, 0]);
  });

  it("does nothing where the lesson is only read or the paste is outside the block", () => {
    const editor = editorWith([video(), text("after")]);
    const element = editor.children[0];
    const outside = paste(clipboard([clip]), { outside: true });

    onVideoPaste({ editor, element, readOnly: true }, paste(clipboard([clip])) as never);
    onVideoPaste({ editor, element, readOnly: false }, outside as never);

    expect(types(editor)).toEqual(["video", "p"]);
    expect(outside.preventDefault).not.toHaveBeenCalled();
  });
});
