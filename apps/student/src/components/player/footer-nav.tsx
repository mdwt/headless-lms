"use client";

import type { CSSProperties } from "react";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";

/** Sticky bottom footer nav (handoff §12). */
export function FooterNav({
  isCompleted,
  prevDisabled,
  nextDisabled,
  isLast,
  onPrev,
  onNext,
  onFinish,
  onMarkComplete,
}: {
  isCompleted: boolean;
  prevDisabled: boolean;
  nextDisabled: boolean;
  isLast: boolean;
  onPrev: () => void;
  onNext: () => void;
  onFinish: () => void;
  onMarkComplete: () => void;
}) {
  const ghost = (disabled: boolean): CSSProperties => ({
    border: "1px solid var(--line-btn)",
    background: "var(--surface)",
    color: disabled ? "var(--ink-faintest)" : "var(--ink-btn)",
    cursor: disabled ? "default" : "pointer",
  });

  return (
    <div className="flex flex-none items-center justify-between gap-3 border-t border-line-strong bg-surface-warm px-[22px] py-3 max-sm:gap-2 max-sm:px-3 max-sm:[body:has(textarea:focus)_&]:hidden">
      <button
        type="button"
        onClick={onPrev}
        disabled={prevDisabled}
        className="inline-flex shrink-0 items-center gap-[7px] rounded-full px-4 py-2.5 text-[13.5px] font-semibold max-sm:px-3"
        style={ghost(prevDisabled)}
      >
        <ChevronLeft className="size-4" />
        Previous
      </button>

      <button
        type="button"
        onClick={onMarkComplete}
        className="inline-flex min-w-0 items-center justify-center gap-2 rounded-full py-[11px] text-center text-[14px] font-semibold"
        style={
          isCompleted
            ? { background: "var(--brand-soft)", color: "var(--brand)", padding: "11px 22px" }
            : { background: "var(--brand)", color: "var(--brand-contrast)", padding: "11px 24px" }
        }
      >
        {isCompleted && <Check className="size-4" strokeWidth={2.4} />}
        {isCompleted ? "Completed" : "Mark as complete"}
      </button>

      <button
        type="button"
        onClick={isLast ? onFinish : onNext}
        disabled={nextDisabled}
        title={nextDisabled ? "Complete this lesson to unlock the next one" : undefined}
        className="inline-flex shrink-0 items-center gap-[7px] rounded-full px-4 py-2.5 text-[13.5px] font-semibold max-sm:px-3"
        style={ghost(nextDisabled)}
      >
        {isLast ? "Finish" : <>Next<span className="max-sm:sr-only"> lesson</span></>}
        <ChevronRight className="size-4" />
      </button>
    </div>
  );
}
