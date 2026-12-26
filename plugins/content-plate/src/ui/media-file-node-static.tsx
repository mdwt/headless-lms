import { FileUp } from "lucide-react";

import type { TFileElement } from "platejs";
import { SlateElement, type SlateElementProps } from "platejs/static";

import { fileLabel, fileLink, type LinkedFileNode } from "./file-link";

export function MediaFileElementStatic(props: SlateElementProps<TFileElement & LinkedFileNode>) {
  const { name } = props.element;
  const link = fileLink(props.element);
  const label = (
    <div className="flex items-center gap-1 p-1">
      <FileUp className="size-5" />
      <div>{fileLabel(props.element)}</div>
    </div>
  );

  return (
    <SlateElement className="my-px rounded-sm" {...props}>
      {link ? (
        <a
          className="group relative m-0 flex cursor-pointer items-center rounded px-0.5 py-[3px] hover:bg-muted"
          contentEditable={false}
          download={name}
          href={link}
          rel="noopener noreferrer"
          role="button"
          target="_blank"
        >
          {label}
        </a>
      ) : (
        <div
          className="relative m-0 flex items-center rounded px-0.5 py-[3px]"
          contentEditable={false}
        >
          {label}
        </div>
      )}

      {props.children}
    </SlateElement>
  );
}
