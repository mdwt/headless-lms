"use client";

import { ResizableProvider } from "@platejs/resizable";
import { BlockMenuPlugin } from "@platejs/selection/react";
import { FileUpIcon } from "lucide-react";
import type { TFileElement } from "platejs";
import {
  PlateElement,
  type PlateElementProps,
  useEditorRef,
  useReadOnly,
  withHOC,
} from "platejs/react";
import { type MouseEvent, useState } from "react";

import { BlockActionButton } from "./block-context-menu";
import { Caption, CaptionTextarea } from "./caption";
import { fileLabel, type LinkedFileNode } from "./file-link";
import { Input } from "./input";

const NAME_PLACEHOLDER = "File name";

export const MediaFileElement = withHOC(
  ResizableProvider,
  function MediaFileElement(props: PlateElementProps) {
    const readOnly = useReadOnly();
    const editor = useEditorRef();

    const onOpenMenu = (e: MouseEvent) => {
      editor.getApi(BlockMenuPlugin).blockMenu.showContextMenu(props.element.id as string, {
        x: e.clientX,
        y: e.clientY,
      });
    };

    return (
      <PlateElement className="my-px rounded-sm" {...props}>
        <div
          className="group relative m-0 flex cursor-pointer items-center rounded px-0.5 py-[3px] transition-bg-ease hover:bg-muted"
          contentEditable={false}
          onClick={onOpenMenu}
          role="button"
        >
          <div className="flex min-w-0 items-center gap-1 p-1">
            <FileUpIcon className="size-5 shrink-0" />
            <FileName element={props.element as TFileElement & LinkedFileNode} />
          </div>

          <Caption align="left">
            <CaptionTextarea
              className="text-left"
              placeholder="Write a caption..."
              readOnly={readOnly}
            />
          </Caption>

          <BlockActionButton className="-translate-y-1/2 top-1/2" />
        </div>

        {props.children}
      </PlateElement>
    );
  },
);

function FileName({ element }: { element: TFileElement & LinkedFileNode }) {
  const editor = useEditorRef();
  const readOnly = useReadOnly();
  const [draft, setDraft] = useState<string | null>(null);
  const name = draft ?? fileLabel(element);

  return (
    <Input
      aria-label={NAME_PLACEHOLDER}
      className="h-6 w-auto min-w-0 px-1 focus:ring-2 focus:ring-brand/30 md:text-base"
      onBlur={() => setDraft(null)}
      onChange={(e) => {
        setDraft(e.target.value);
        editor.tf.setNodes({ name: e.target.value }, { at: element });
      }}
      onClick={(e) => e.stopPropagation()}
      placeholder={NAME_PLACEHOLDER}
      readOnly={readOnly}
      size={Math.max(name.length, NAME_PLACEHOLDER.length)}
      value={name}
      variant="link"
    />
  );
}
