import { PlaceholderPlugin } from "@platejs/media/react";
import type { Value } from "platejs";
import { createPlateEditor, getEditorPlugin } from "platejs/react";
import { describe, expect, it, vi } from "vitest";

import { CodeBlockKit } from "./code-block-kit";
import { MediaKit } from "./media-kit";
import { pasteFilesBesideMedia } from "./media-paste";
import { TableKit } from "./table-kit";

vi.mock("react-tweet", () => ({ Tweet: () => null }));

const clip = (name = "clip.mp4") => new File(["x"], name, { type: "video/mp4" });
const clipboard = (files: File[], types = ["Files"]) =>
  ({ files, types }) as unknown as DataTransfer;

const text = (value: string) => ({ type: "p", children: [{ text: value }] });
const media = (type: string) => ({ type, id: `${type}-1`, children: [{ text: "" }] });

function editorAt(value: { type: string }[], path: number[]) {
  const editor = createPlateEditor({
    plugins: [...CodeBlockKit, ...TableKit, ...MediaKit],
    value: value as Value,
  });
  editor.tf.select({ path, offset: 0 });
  return editor;
}

const types = (editor: ReturnType<typeof editorAt>) => editor.children.map((node) => node.type);

function held(editor: ReturnType<typeof editorAt>, path: number[]) {
  const id = editor.api.node(path)?.[0].id as string;
  return editor.getApi(PlaceholderPlugin).placeholder.getUploadingFile(id)?.name;
}

describe("pasteFilesBesideMedia", () => {
  it.each(["video", "img", "audio", "file"])(
    "keeps a selected %s and adds the file after it",
    (type) => {
      const editor = editorAt([media(type), text("after")], [0, 0]);

      expect(pasteFilesBesideMedia(editor, clipboard([clip()]))).toBe(true);

      expect(types(editor)).toEqual([type, "placeholder", "p"]);
    },
  );

  it("adds several files in order", () => {
    const editor = editorAt([media("video"), text("after")], [0, 0]);

    pasteFilesBesideMedia(editor, clipboard([clip("1.mp4"), clip("2.mp4")]));

    const files = editor.children
      .filter((node) => node.type === "placeholder")
      .map(
        (node) =>
          editor.getApi(PlaceholderPlugin).placeholder.getUploadingFile(node.id as string)?.name,
      );
    expect(files).toEqual(["1.mp4", "2.mp4"]);
  });

  it("keeps a placeholder that is still uploading", () => {
    const editor = editorAt([media("placeholder"), text("after")], [0, 0]);
    editor.getApi(PlaceholderPlugin).placeholder.addUploadingFile("placeholder-1", clip());

    expect(pasteFilesBesideMedia(editor, clipboard([clip()]))).toBe(true);
    expect(types(editor)).toEqual(["placeholder", "placeholder", "p"]);
  });

  it("fills an empty paragraph in a column and keeps the video in the other column", () => {
    const column = (child: object) => ({ type: "column", children: [child] });
    const group = { type: "column_group", children: [column(media("video")), column(text(""))] };
    const editor = editorAt([group, text("after")], [0, 1, 0, 0]);

    expect(pasteFilesBesideMedia(editor, clipboard([clip()]))).toBe(true);

    expect(types(editor)).toEqual(["column_group", "p"]);
    expect(editor.api.node([0, 0, 0])?.[0].type).toBe("video");
    expect(editor.api.node([0, 1, 0])?.[0].type).toBe("placeholder");
  });

  it("leaves an empty code block to Plate, which puts the upload in its place", () => {
    const code = {
      type: "code_block",
      children: [{ type: "code_line", children: [{ text: "" }] }],
    };
    const editor = editorAt([code, text("after")], [0, 0, 0]);

    expect(pasteFilesBesideMedia(editor, clipboard([clip()]))).toBe(false);
    expect(types(editor)).toEqual(["code_block", "p"]);

    const event = {
      clipboardData: clipboard([clip()]),
      preventDefault: () => undefined,
      stopPropagation: () => undefined,
    };
    const { handlers } = editor.getPlugin(PlaceholderPlugin);
    handlers.onPaste?.({ ...getEditorPlugin(editor, PlaceholderPlugin), event } as never);
    expect(types(editor)).toEqual(["placeholder", "p"]);
  });

  it("adds a file after an empty code block in a column and keeps the video beside it", () => {
    const code = {
      type: "code_block",
      children: [{ type: "code_line", children: [{ text: "" }] }],
    };
    const column = (child: object) => ({ type: "column", children: [child] });
    const group = { type: "column_group", children: [column(media("video")), column(code)] };
    const editor = editorAt([group, text("after")], [0, 1, 0, 0, 0]);

    expect(pasteFilesBesideMedia(editor, clipboard([clip()]))).toBe(true);

    expect(editor.api.node([0, 0, 0])?.[0].type).toBe("video");
    expect(editor.api.node([0, 1, 0])?.[0].type).toBe("code_block");
    expect(editor.api.node([0, 1, 1])?.[0].type).toBe("placeholder");
  });

  it("adds a file after a code block that has text", () => {
    const code = {
      type: "code_block",
      children: [
        { type: "code_line", children: [{ text: "const a = 1;" }] },
        { type: "code_line", children: [{ text: "" }] },
      ],
    };

    for (const line of [0, 1]) {
      const editor = editorAt([code, text("after")], [0, line, 0]);
      expect(pasteFilesBesideMedia(editor, clipboard([clip()]))).toBe(true);
      expect(types(editor)).toEqual(["code_block", "placeholder", "p"]);
      expect(editor.children[0]).toMatchObject(code);
      expect(held(editor, [1])).toBe("clip.mp4");
    }

    const column = (child: object) => ({ type: "column", children: [child] });
    const group = { type: "column_group", children: [column(text("words")), column(code)] };
    const editor = editorAt([group, text("after")], [0, 1, 0, 0, 0]);
    expect(pasteFilesBesideMedia(editor, clipboard([clip()]))).toBe(true);
    expect(editor.api.node([0, 1, 0])?.[0]).toMatchObject(code);
    expect(held(editor, [0, 1, 1])).toBe("clip.mp4");
  });

  it("adds a file after a video or an empty code block beside a column with text", () => {
    const column = (child: object) => ({ type: "column", children: [child] });
    const code = {
      type: "code_block",
      children: [{ type: "code_line", children: [{ text: "" }] }],
    };

    for (const [block, start] of [
      [media("video"), [0, 1, 0, 0]],
      [code, [0, 1, 0, 0, 0]],
    ] as const) {
      const group = { type: "column_group", children: [column(text("words")), column(block)] };
      const editor = editorAt([group, text("after")], [...start]);
      expect(pasteFilesBesideMedia(editor, clipboard([clip()]))).toBe(true);
      expect(editor.api.node([0, 1, 0])?.[0].type).toBe(block.type);
      expect(held(editor, [0, 1, 1])).toBe("clip.mp4");
    }
  });

  it("fills an empty table cell and keeps the table", () => {
    const cell = () => ({ type: "td", children: [text("")] });
    const table = { type: "table", children: [{ type: "tr", children: [cell(), cell()] }] };
    const editor = editorAt([table, text("after")], [0, 0, 1, 0, 0]);

    expect(pasteFilesBesideMedia(editor, clipboard([clip()]))).toBe(true);

    expect(types(editor)).toEqual(["table", "p"]);
    const placeholder = editor.api.node([0, 0, 1, 0])?.[0];
    expect(placeholder?.type).toBe("placeholder");
    expect(
      editor.getApi(PlaceholderPlugin).placeholder.getUploadingFile(placeholder?.id as string)
        ?.name,
    ).toBe("clip.mp4");
  });

  it("leaves an empty placeholder, text and pasted HTML to Plate", () => {
    const empty = editorAt([media("placeholder"), text("after")], [0, 0]);
    expect(pasteFilesBesideMedia(empty, clipboard([clip()]))).toBe(false);

    const words = editorAt([media("video"), text("after")], [1, 0]);
    expect(pasteFilesBesideMedia(words, clipboard([clip()]))).toBe(false);

    const html = editorAt([media("video"), text("after")], [0, 0]);
    expect(pasteFilesBesideMedia(html, clipboard([clip()], ["Files", "text/html"]))).toBe(false);
    expect(pasteFilesBesideMedia(html, clipboard([], ["text/plain"]))).toBe(false);
  });
});
