"use client";

import { Tooltip } from "@base-ui/react/tooltip";
import { barOf } from "../../lib/video-pricing/src/bar";
import { formatMoney } from "../../lib/video-pricing/src/format";
import { COVERED_LABEL, partLabel } from "../../lib/video-pricing/src/labels";
import type { BackendEstimate } from "../../lib/video-pricing/src/model";
import type { CostScale } from "../../lib/video-pricing/src/scale";
import { cn } from "../../lib/utils";
import { COVERED_FILL, HATCH, PART_FILLS, PART_ORDER } from "./cost-parts";

const CUT_END =
  "mask-[linear-gradient(110deg,#000_calc(100%-14px),transparent_calc(100%-13.5px)_calc(100%-10.5px),#000_calc(100%-10px))]";

export function Gridlines({ scale }: { scale: CostScale }) {
  return (
    <span aria-hidden="true" className="pointer-events-none absolute inset-0">
      {[0, ...scale.ticks].map((tick) => (
        <span
          key={tick}
          className={cn("absolute inset-y-0 w-px", tick === 0 ? "bg-line-strong" : "bg-line")}
          style={{ left: `${scale.position(tick)}%` }}
        />
      ))}
    </span>
  );
}

export function CostBar({ row, scale }: { row: BackendEstimate; scale: CostScale }) {
  const { segments, length, cut } = barOf(row, scale);
  const share = (amount: number) => `${(amount / length) * 100}%`;

  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        delay={150}
        closeOnClick
        render={<span />}
        aria-hidden="true"
        className="relative flex h-7 w-full items-center"
      >
        {length > 0 && (
          <span
            className={cn(
              "@container/bar block h-3.5 transition-[width] duration-250 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none",
              cut && CUT_END,
            )}
            style={{ width: `max(${scale.position(length)}%, 3px)` }}
          >
            <span
              className={cn(
                "relative block h-full overflow-hidden",
                !cut && "rounded-r-[2px] @min-[1.5rem]/bar:rounded-r-[4px]",
              )}
            >
              {segments.map(({ id, covered, from, to }, index) => (
                <span
                  key={`${id}-${covered}`}
                  className="absolute inset-y-0 min-w-px"
                  style={{ left: share(from), width: share(to - from) }}
                >
                  <span
                    className={cn(
                      "block h-full",
                      index < segments.length - 1 && "w-[max(50%,calc(100%-2px))]",
                      PART_FILLS[id],
                      covered && HATCH,
                    )}
                  />
                </span>
              ))}
            </span>
          </span>
        )}
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner side="top" align="start" sideOffset={4} className="z-50">
          <Tooltip.Popup className="origin-(--transform-origin) rounded-[9px] bg-popover px-3 py-2.5 text-[13px] text-body shadow-float ring-1 ring-line transition-[scale,opacity] duration-125 ease-out data-ending-style:scale-97 data-ending-style:opacity-0 data-instant:duration-0 data-starting-style:scale-97 data-starting-style:opacity-0">
            <ul role="list" className="flex flex-col gap-1">
              {partsOf(row).map((part) => (
                <li key={part.id} className="flex items-center gap-2">
                  <PartMark fill={part.fill} />
                  <span className="flex-1 pr-5">{part.label}</span>
                  <span className="font-medium text-foreground tabular-nums">
                    {formatMoney(part.amount)}
                  </span>
                </li>
              ))}
            </ul>
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

export function partsOf(row: BackendEstimate) {
  const parts = PART_ORDER.filter((id) => row.breakdown[id] !== 0).map((id) => {
    const amount = row.breakdown[id];
    return amount < 0
      ? { id, amount, label: COVERED_LABEL, fill: COVERED_FILL }
      : { id, amount, label: partLabel(row, id), fill: PART_FILLS[id] };
  });
  return parts.length > 0
    ? parts
    : [{ id: "storage", amount: 0, label: partLabel(row, "storage"), fill: PART_FILLS.storage }];
}

export function PartMark({ fill }: { fill: string }) {
  return <span aria-hidden="true" className={cn("size-2.5 shrink-0 rounded-[3px]", fill)} />;
}
