// @vitest-environment jsdom
import type { Value } from "platejs";
import { createPlateEditor, Plate, PlateContent } from "platejs/react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react-tweet", () => ({ Tweet: () => null }));
vi.mock("./media-video-node", () => ({ MediaVideoElement: () => null }));

import { MediaKit } from "../editor/plugins/media-kit";

const URL_OF_FILE = "https://example.com/files/handout.pdf";

let root: Root;
let container: HTMLElement;

async function open(name?: string) {
  const editor = createPlateEditor({
    plugins: MediaKit,
    value: [{ type: "file", url: URL_OF_FILE, name, children: [{ text: "" }] }] as Value,
  });
  await act(async () =>
    root.render(
      <Plate editor={editor}>
        <PlateContent />
      </Plate>,
    ),
  );
  return editor;
}

const nameInput = () => container.querySelector<HTMLInputElement>("input[aria-label='File name']")!;

const type = (value: string) =>
  act(async () => {
    const input = nameInput();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("the name of a File block in the editor", () => {
  it("is the file name in the address when the block has none", async () => {
    await open();

    expect(nameInput().value).toBe("handout.pdf");
  });

  it("is stored on the block as the author types it", async () => {
    const editor = await open("handout.pdf");
    await type("Week 1 handout");

    expect(nameInput().value).toBe("Week 1 handout");
    expect(editor.children[0]).toMatchObject({ name: "Week 1 handout", url: URL_OF_FILE });
  });

  it("goes back to the file name in the address once it is left empty", async () => {
    await open("Week 1 handout");
    await type("");
    expect(nameInput().value).toBe("");

    await act(async () => {
      nameInput().dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    expect(nameInput().value).toBe("handout.pdf");
  });
});
