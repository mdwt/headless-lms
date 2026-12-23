import { PlaceholderPlugin } from "@platejs/media/react";
import type { Value } from "platejs";
import { createPlateEditor, getEditorPlugin } from "platejs/react";
import { describe, expect, it, vi } from "vitest";

import { CalloutKit } from "./callout-kit";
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
    plugins: [...CodeBlockKit, ...CalloutKit, ...TableKit, ...MediaKit],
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

  describe("over a selection that starts in a code block", () => {
    const code = (...lines: string[]) => ({
      type: "code_block",
      children: lines.map((line) => ({ type: "code_line", children: [{ text: line }] })),
    });
    const words = (node: object): string =>
      "text" in node
        ? String(node.text)
        : (node as { children: object[] }).children.map(words).join("|");

    function pasteOver(
      value: { type: string }[],
      from: [number[], number],
      to: [number[], number],
    ) {
      const editor = editorAt(value, from[0]);
      const data = clipboard([clip()]);
      editor.tf.select({
        anchor: { path: from[0], offset: from[1] },
        focus: { path: to[0], offset: to[1] },
      });
      if (!pasteFilesBesideMedia(editor, data)) {
        editor.getPlugin(PlaceholderPlugin).handlers.onPaste?.({
          ...getEditorPlugin(editor, PlaceholderPlugin),
          event: { clipboardData: data, preventDefault() {}, stopPropagation() {} },
        } as never);
      }
      const uploads = [...editor.api.nodes({ at: [], match: { type: "placeholder" } })].map(
        ([, path]) => held(editor, path),
      );
      expect(uploads).toEqual(["clip.mp4"]);
      return editor;
    }
    const blocks = (editor: ReturnType<typeof editorAt>) =>
      editor.children.map((node) => `${node.type}: ${words(node)}`);

    it.each([
      ["forwards", false],
      ["backwards", true],
    ])("puts the file in place of the selected text, selected %s", (_, isBackward) => {
      const start: [number[], number] = [[0, 0, 0], 2];
      const end: [number[], number] = [[1, 0], 3];
      const value = [code("aaaa", "bbbb"), text("world")];
      const editor = isBackward ? pasteOver(value, end, start) : pasteOver(value, start, end);

      expect(blocks(editor)).toEqual(["code_block: aa", "placeholder: ", "p: ld"]);
    });

    it("gives the selected text back with one undo", () => {
      const editor = pasteOver([code("aaaa"), text("world")], [[0, 0, 0], 2], [[1, 0], 3]);
      editor.tf.undo();
      expect(blocks(editor)).toEqual(["code_block: aaaa", "p: world"]);
    });

    it("does the same inside one code block and between two", () => {
      const one = pasteOver([code("aaaa", "bbbb"), text("x")], [[0, 0, 0], 2], [[0, 1, 0], 2]);
      expect(blocks(one)).toEqual(["code_block: aabb", "placeholder: ", "p: x"]);

      const two = pasteOver([code("aaaa"), code("bbbb")], [[0, 0, 0], 2], [[1, 0, 0], 2]);
      expect(blocks(two)).toEqual(["code_block: aa", "placeholder: ", "code_block: bb"]);
    });

    it("takes every block between the two ends", () => {
      const value = [code("aaaa"), text("mid"), media("video"), text("world")];
      const editor = pasteOver(value, [[0, 0, 0], 2], [[3, 0], 3]);
      expect(blocks(editor)).toEqual(["code_block: aa", "placeholder: ", "p: ld"]);
    });

    it("takes a video that follows the code block, and keeps the text after the selection", () => {
      const value = [code("aaaa"), media("video"), text("world")];
      const editor = pasteOver(value, [[0, 0, 0], 2], [[2, 0], 3]);
      expect(blocks(editor)).toEqual(["code_block: aa", "placeholder: ", "p: ld"]);
    });

    it("keeps a video that the selection ends on", () => {
      const value = [code("aaaa"), text("mid"), media("video"), text("x")];
      const editor = pasteOver(value, [[0, 0, 0], 2], [[2, 0], 0]);
      expect(blocks(editor)).toEqual(["code_block: aa", "placeholder: ", "video: ", "p: x"]);
    });

    it("keeps the paragraph whole when the selection only reaches its start", () => {
      const editor = pasteOver([code("aaaa"), text("world")], [[0, 0, 0], 2], [[1, 0], 0]);
      expect(blocks(editor)).toEqual(["code_block: aa", "placeholder: ", "p: world"]);
    });

    it("replaces a code block that is selected whole", () => {
      const editor = pasteOver([code("aaaa"), text("world")], [[0, 0, 0], 0], [[1, 0], 3]);
      expect(blocks(editor)).toEqual(["placeholder: ", "p: ld"]);
    });

    const cell = (...children: object[]) => ({ type: "td", children });
    const table = (...rows: object[][]) => ({
      type: "table",
      children: rows.map((children) => ({ type: "tr", children })),
    });

    it.each([
      ["a table", table([cell(text("one")), cell(text("two"))])],
      ["a callout", { type: "callout", children: [{ text: "note" }] }],
      ["a second code block", code("bbbb", "cccc")],
    ])("takes %s that lies wholly inside the selection", (_, block) => {
      const value = [code("aaaa"), block, text("world")];
      const editor = pasteOver(value, [[0, 0, 0], 2], [[2, 0], 3]);
      expect(blocks(editor)).toEqual(["code_block: aa", "placeholder: ", "p: ld"]);
      editor.tf.undo();
      expect(blocks(editor)).toEqual(value.map((node) => `${node.type}: ${words(node)}`));
    });

    it("takes a block that the selection covers to its last character", () => {
      const value = [code("aaaa"), text("mid"), text("world"), text("after")];
      const editor = pasteOver(value, [[0, 0, 0], 2], [[2, 0], 5]);
      expect(blocks(editor)).toEqual(["code_block: aa", "placeholder: ", "p: after"]);
    });

    it("keeps the lines after the selection in the code block it ends in", () => {
      const value = [code("aaaa"), code("bbbb", "world", "dddd"), text("x")];
      const editor = pasteOver(value, [[0, 0, 0], 2], [[1, 1, 0], 3]);
      expect(blocks(editor)).toEqual([
        "code_block: aa",
        "placeholder: ",
        "code_block: ld|dddd",
        "p: x",
      ]);
    });

    it("empties the cells between the two ends and keeps the table", () => {
      const value = [
        table(
          [cell(code("aaaa")), cell(text("one"), text("two"))],
          [cell(text("three")), cell(text("world"))],
        ),
        text("x"),
      ];
      const editor = pasteOver(value, [[0, 0, 0, 0, 0, 0], 2], [[0, 1, 1, 0, 0], 3]);
      expect(blocks(editor)).toEqual(["table: aa||||ld", "p: x"]);
      expect(held(editor, [0, 0, 0, 1])).toBe("clip.mp4");
      expect(editor.children[0]).toMatchObject(
        table(
          [cell(code("aa"), { type: "placeholder" }), cell(text(""))],
          [cell(text("")), cell(text("ld"))],
        ),
      );
    });

    it("keeps the columns when the selection crosses them", () => {
      const column = (child: object) => ({ type: "column", children: [child] });
      const group = {
        type: "column_group",
        children: [column(code("aaaa")), column(text("mid")), column(text("world"))],
      };
      const editor = pasteOver([group, text("")], [[0, 0, 0, 0, 0], 2], [[0, 2, 0, 0], 3]);
      expect(held(editor, [0, 0, 1])).toBe("clip.mp4");
      expect(words(editor.children[0]!)).toBe("aa||ld");
    });
  });

  it("leaves the code selection as it is when the clipboard also holds HTML", () => {
    const code = {
      type: "code_block",
      children: [{ type: "code_line", children: [{ text: "const a = 1;" }] }],
    };
    const editor = editorAt([code, text("after")], [0, 0, 0]);
    editor.tf.select({
      anchor: { path: [0, 0, 0], offset: 2 },
      focus: { path: [1, 0], offset: 3 },
    });
    const { selection } = editor;

    expect(pasteFilesBesideMedia(editor, clipboard([clip()], ["Files", "text/html"]))).toBe(false);

    expect(editor.children).toMatchObject([code, text("after")]);
    expect(editor.selection).toEqual(selection);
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
