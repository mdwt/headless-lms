// @vitest-environment jsdom
import { PlaceholderPlugin } from "@platejs/media/react";
import type { Value } from "platejs";
import { createPlateEditor, Plate, PlateContent, type PlateElementProps } from "platejs/react";
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("react-tweet", () => ({ Tweet: () => null }));
vi.mock("./media-video-node", () => ({
  MediaVideoElement: ({ attributes, children }: PlateElementProps) => (
    <div {...attributes}>{children}</div>
  ),
}));

import { assetIds } from "../asset-ids";
import { withoutAssetUrls } from "../asset-urls";
import { MediaKit } from "../editor/plugins/media-kit";
import { type UploadedFile, type UploadHandler, UploadProvider } from "../hooks/use-upload-file";

interface Send {
  signal: AbortSignal;
  resolve: (file: UploadedFile) => void;
  reject: (error: Error) => void;
}

const clip = () => new File(["x"], "clip.mp4", { type: "video/mp4" });
const uploaded: UploadedFile = {
  id: "ast_1",
  name: "clip.mp4",
  size: 1,
  type: "video/mp4",
  url: "https://media.test/clip.mp4",
  delivery: "file",
};

let root: Root;
let container: HTMLElement;
let sends: Send[];

const uploadFile: UploadHandler = (_file, { signal }) =>
  new Promise((resolve, reject) => {
    sends.push({ signal, resolve, reject });
    signal.addEventListener("abort", () => reject(signal.reason as Error));
  });

const text = (value: string) => ({ type: "p", children: [{ text: value }] });

async function open() {
  const editor = createPlateEditor({
    plugins: MediaKit,
    value: [text("before"), text("after")] as Value,
  });
  await act(async () =>
    root.render(
      <StrictMode>
        <UploadProvider uploadFile={uploadFile}>
          <Plate editor={editor}>
            <PlateContent />
          </Plate>
        </UploadProvider>
      </StrictMode>,
    ),
  );
  await act(async () => {
    editor
      .getTransforms(PlaceholderPlugin)
      .insert.media([clip()] as unknown as FileList, { at: [1], nextBlock: false });
  });
  return editor;
}

type TestEditor = Awaited<ReturnType<typeof open>>;

const types = (editor: TestEditor) => editor.children.map((node) => node.type);
const change = (edit: () => void) => act(async () => edit());
const newBatch = (editor: TestEditor, edit: () => void) =>
  change(() => editor.tf.withNewBatch(edit));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  sends = [];
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("a placeholder that is uploading", () => {
  it("keeps sending while its block is in the document", async () => {
    const editor = await open();
    await newBatch(editor, () => editor.tf.insertText("x", { at: { path: [0, 0], offset: 0 } }));
    await newBatch(editor, () => editor.tf.moveNodes({ at: [1], to: [0] }));

    expect(types(editor)).toEqual(["placeholder", "p", "p"]);
    expect(sends).toHaveLength(1);
    expect(sends[0]?.signal.aborted).toBe(false);
    expect(container.textContent).toContain("clip.mp4");
  });

  it("puts a video in the content by its id while the host is still processing it", async () => {
    const editor = await open();
    await change(() =>
      sends[0]?.resolve({ ...uploaded, status: "processing", url: null, delivery: null }),
    );

    expect(types(editor)).toEqual(["p", "video", "p"]);
    expect(assetIds(editor.children)).toEqual(["ast_1"]);
    expect(withoutAssetUrls(editor.children)[1]).not.toHaveProperty("status");
  });

  it("stops the send when its block is deleted, without a message", async () => {
    const editor = await open();
    await newBatch(editor, () => editor.tf.removeNodes({ at: [1] }));

    expect(sends).toHaveLength(1);
    expect(sends[0]?.signal.aborted).toBe(true);
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("comes back idle with one undo after the delete", async () => {
    const editor = await open();
    await newBatch(editor, () => editor.tf.removeNodes({ at: [1] }));
    await change(() => editor.tf.undo());

    expect(types(editor)).toEqual(["p", "placeholder", "p"]);
    expect(sends).toHaveLength(1);
    expect(container.textContent).toContain("Add a video");
    expect(container.textContent).not.toContain("clip.mp4");
  });

  it("comes back idle when the upload had failed before the delete", async () => {
    const editor = await open();
    await change(() => sends[0]?.reject(new Error("No room.")));
    await newBatch(editor, () => editor.tf.removeNodes({ at: [1] }));
    await change(() => editor.tf.undo());

    expect(types(editor)).toEqual(["p", "placeholder", "p"]);
    expect(sends).toHaveLength(1);
    expect(container.textContent).toContain("Add a video");
  });

  it("keeps sending when the editor itself closes", async () => {
    await open();
    await act(async () => root.render(null));

    expect(sends[0]?.signal.aborted).toBe(false);
  });

  it("becomes the media node when the upload succeeds, and stops nothing", async () => {
    const editor = await open();
    const id = editor.children[1]?.id as string;
    await change(() => sends[0]?.resolve(uploaded));

    expect(editor.children[1]).toMatchObject({ type: "video", assetId: "ast_1" });
    expect(sends[0]?.signal.aborted).toBe(false);
    expect(editor.getApi(PlaceholderPlugin).placeholder.getUploadingFile(id)?.name).toBe(
      "clip.mp4",
    );

    await change(() => editor.tf.undo());
    expect(types(editor)).toEqual(["p", "placeholder", "p"]);
    expect(sends).toHaveLength(1);
    expect(container.textContent).toContain("Add a video");
  });
});
