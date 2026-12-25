import { PlaceholderPlugin } from "@platejs/media/react";
import {
  ElementApi,
  KEYS,
  NodeApi,
  type Path,
  PathApi,
  type Point,
  PointApi,
  RangeApi,
  type TElement,
} from "platejs";
import { createPlatePlugin, type PlateEditor } from "platejs/react";

function deleteSelectionFromCode(editor: PlateEditor): void {
  const { selection } = editor;
  if (!selection || RangeApi.isCollapsed(selection)) return;

  const [start, end] = RangeApi.edges(selection);
  const code = editor.api.above({ at: start, match: { type: editor.getType(KEYS.codeBlock) } });
  const codeEnd = code && editor.api.end(code[1]);
  if (!codeEnd) return;

  editor.tf.withoutNormalizing(() => {
    if (PointApi.isAfter(end, codeEnd)) deleteBetween(editor, codeEnd, end);
    const last = PointApi.isAfter(end, codeEnd) ? codeEnd : end;
    editor.tf.select(start);
    if (PointApi.isAfter(last, start)) editor.tf.delete({ at: { anchor: start, focus: last } });
  });
}

function deleteBetween(editor: PlateEditor, codeEnd: Point, end: Point): void {
  const row = editor.getType(KEYS.tr);
  const cells = [KEYS.td, KEYS.th].map((key) => editor.getType(key));

  const isSelectedWhole = (path: Path) => {
    const first = editor.api.start(path);
    const last = editor.api.end(path);
    if (!first || !last || !PointApi.isAfter(first, codeEnd)) return false;
    return PointApi.isBefore(first, end) && !PointApi.isAfter(last, end);
  };

  const endRef = editor.api.pointRef(end);
  const covered = [
    ...editor.api.nodes<TElement>({
      at: { anchor: codeEnd, focus: end },
      match: (node, path) =>
        ElementApi.isElement(node) &&
        editor.api.isBlock(node) &&
        node.type !== row &&
        isSelectedWhole(path),
      mode: "highest",
    }),
  ];
  for (const [node, path] of covered.reverse()) {
    if (cells.includes(node.type)) {
      editor.tf.replaceNodes(editor.api.create.block(), { at: path, children: true });
    } else {
      editor.tf.removeNodes({ at: path });
    }
  }

  const to = endRef.unref();
  const last = to && editor.api.block({ at: to });
  const from = last && editor.api.start(last[1]);
  if (from && PointApi.isAfter(to, from)) {
    editor.tf.delete({ at: { anchor: from, focus: to } });
  }
}

export function pasteFilesBesideMedia(editor: PlateEditor, data: DataTransfer): boolean {
  if (data.files.length === 0 || data.types.includes("text/html")) return false;

  deleteSelectionFromCode(editor);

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
