import { ChevronRightIcon } from "lucide-react";
import { SlateElement, type SlateElementProps } from "platejs/static";

export function ToggleGroupElementStatic(props: SlateElementProps) {
  return <SlateElement {...props} as="details" />;
}

export function ToggleElementStatic(props: SlateElementProps) {
  return (
    <SlateElement
      {...props}
      as="summary"
      className="mb-1 block cursor-pointer list-none pl-6 [&::-webkit-details-marker]:hidden"
    >
      <span
        className="absolute top-0.5 left-0 flex select-none items-center justify-center rounded-sm p-px transition-bg-ease hover:bg-slate-200"
        contentEditable={false}
      >
        <ChevronRightIcon className="transition-transform duration-75 [details[open]>summary_&]:rotate-90" />
      </span>
      {props.children}
    </SlateElement>
  );
}
