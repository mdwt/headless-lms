import { createPlateEditor } from "platejs/react";
import { describe, expect, it } from "vitest";

import { AutoformatKit } from "./autoformat-kit";

function typed(text: string): string {
  const editor = createPlateEditor({
    plugins: AutoformatKit,
    value: [{ type: "p", children: [{ text: "" }] }],
  });
  editor.tf.select(editor.api.end([]));
  for (const character of text) {
    editor.tf.insertText(character);
  }
  return editor.api.string([]);
}

describe("text typed in the editor", () => {
  it.each([
    "See https://example.com/page for more",
    "Due on 1/2/2027",
    "a != b",
    "a == b",
    "a >= b",
    "20 +-2",
    "100%%",
  ])("keeps %s as typed", (text) => {
    expect(typed(text)).toBe(text);
  });
});
