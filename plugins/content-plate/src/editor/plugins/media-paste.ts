import { PlaceholderPlugin } from "@platejs/media/react";
import { KEYS, NodeApi, PathApi, type TElement } from "platejs";
import { createPlatePlugin, type PlateEditor } from "platejs/react";

export function pasteFilesBesideMedia(editor: PlateEditor, data: DataTransfer): boolean {
  if (data.files.length === 0 || data.types.includes("text/html")) return false;

  const lowest = editor.api.block();
  const highest = editor.api.block({ highest: true });
  if (!lowest || !highest) return false;

  const isCode = lowest[0].type === editor.getType(KEYS.codeLine);
  const [node, path] = isCode ? (editor.api.parent<TElement>(lowest[1]) ?? lowest) : lowest;
  const holdsNoMedia = isCode || editor.api.isVoid(node);
  if (!holdsNoMedia && NodeApi.string(highest[0]).length > 0) return false;

  const insert = editor.getTransforms(PlaceholderPlugin).insert.media;

  const isEmptyPlaceholder =
    node.type === editor.getType(KEYS.placeholder) &&
    !editor.getApi(PlaceholderPlugin).placeholder.getUploadingFile(node.id as string);
  const isTopLevel = PathApi.equals(path, highest[1]);
  const isEmpty = isEmptyPlaceholder || (!editor.api.isVoid(node) && !NodeApi.string(node));
  if (isTopLevel && isEmpty) return false;

  if (!isEmptyPlaceholder && node.type !== editor.getType(KEYS.p)) {
    insert(data.files, { at: PathApi.next(path), nextBlock: false });
    return true;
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
