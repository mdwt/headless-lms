import type { ClipboardEvent, KeyboardEvent, SyntheticEvent } from "react";
import type { TElement } from "platejs";
import type { PlateEditor } from "platejs/react";

import { pasteFilesBesideMedia } from "../editor/plugins/media-paste";

interface VideoBlock {
  editor: PlateEditor;
  element: TElement;
  readOnly: boolean;
}

const KEY_CONTROLS =
  'button, a, input, select, textarea, [role="slider"], [role="menu"], [role^="menuitem"]';

export function onVideoKeyDown(
  { editor, element, readOnly }: VideoBlock,
  event: KeyboardEvent<HTMLElement>,
): void {
  if (readOnly || !isInside(event)) return;
  if (event.key !== "Backspace" && event.key !== "Delete") return;
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  if (event.currentTarget.ownerDocument.fullscreenElement) return;
  if ((event.target as Element).closest(KEY_CONTROLS)) return;
  if (deleteVideoBlock(editor, element)) stop(event);
}

export function onVideoPaste(
  { editor, element, readOnly }: VideoBlock,
  event: ClipboardEvent<HTMLElement>,
): void {
  if (readOnly || !isInside(event)) return;
  if (pasteAtVideoBlock(editor, element, event.clipboardData)) stop(event);
}

function isInside(event: SyntheticEvent<HTMLElement>): boolean {
  return event.currentTarget.contains(event.target as Node);
}

function stop(event: SyntheticEvent): void {
  event.preventDefault();
  event.stopPropagation();
}

function deleteVideoBlock(editor: PlateEditor, element: TElement): boolean {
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

function pasteAtVideoBlock(editor: PlateEditor, element: TElement, data: DataTransfer): boolean {
  const path = editor.api.findPath(element);
  if (!path) return false;

  editor.tf.select(editor.api.start(path));
  editor.tf.focus();
  if (!pasteFilesBesideMedia(editor, data)) editor.tf.insertData(data);
  return true;
}
