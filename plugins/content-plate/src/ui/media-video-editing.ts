import type { TElement } from "platejs";
import type { PlateEditor } from "platejs/react";

import { pasteFilesBesideMedia } from "../editor/plugins/media-paste";

export function deleteVideoBlock(editor: PlateEditor, element: TElement, key: string): boolean {
  if (key !== "Backspace" && key !== "Delete") return false;

  const path = editor.api.findPath(element);
  if (!path) return false;

  const alone = editor.api.parent(path)?.[0].children.length === 1;
  const before = alone ? undefined : editor.api.before(path);

  editor.tf.withoutNormalizing(() => {
    editor.tf.removeNodes({ at: path });
    if (alone) editor.tf.insertNodes(editor.api.create.block(), { at: path });
  });
  editor.tf.select(before ?? editor.api.start(path) ?? editor.api.start([]));
  editor.tf.focus();
  return true;
}

export function pasteAtVideoBlock(
  editor: PlateEditor,
  element: TElement,
  data: DataTransfer,
): boolean {
  const path = editor.api.findPath(element);
  if (!path) return false;

  editor.tf.select(editor.api.start(path));
  editor.tf.focus();
  if (!pasteFilesBesideMedia(editor, data)) editor.tf.insertData(data);
  return true;
}
