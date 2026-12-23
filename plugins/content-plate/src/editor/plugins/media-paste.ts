import { PlaceholderPlugin } from "@platejs/media/react";
import { KEYS, NodeApi, PathApi } from "platejs";
import { createPlatePlugin, type PlateEditor } from "platejs/react";

export function pasteFilesBesideMedia(editor: PlateEditor, data: DataTransfer): boolean {
  if (data.files.length === 0 || data.types.includes("text/html")) return false;

  const lowest = editor.api.block();
  const highest = editor.api.block({ highest: true });
  if (!lowest || !highest || NodeApi.string(highest[0]).length > 0) return false;

  const [node, path] = lowest;
  const insert = editor.getTransforms(PlaceholderPlugin).insert.media;

  if (editor.api.isVoid(node)) {
    const empty =
      node.type === editor.getType(KEYS.placeholder) &&
      !editor.getApi(PlaceholderPlugin).placeholder.getUploadingFile(node.id as string);
    if (empty && PathApi.equals(path, highest[1])) return false;
    if (!empty) {
      insert(data.files, { at: PathApi.next(path), nextBlock: false });
      return true;
    }
  } else if (PathApi.equals(path, highest[1])) {
    return false;
  }

  editor.tf.withoutNormalizing(() => {
    editor.tf.removeNodes({ at: path });
    insert(data.files, { at: path, nextBlock: false });
  });
  return true;
}

export const MediaPastePlugin = createPlatePlugin({
  key: "mediaPaste",
  handlers: {
    onPaste: ({ editor, event }) => {
      if (!pasteFilesBesideMedia(editor, event.clipboardData)) return false;
      event.preventDefault();
      event.stopPropagation();
      return true;
    },
  },
});
