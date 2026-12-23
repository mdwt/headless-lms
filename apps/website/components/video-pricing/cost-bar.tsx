"use client";

import { Tooltip } from "@base-ui/react/tooltip";
import { chargesOf, drawnParts } from "@/lib/video-pricing/src/drawn-parts";
import type { BackendEstimate } from "@/lib/video-pricing/src/model";
import { cn } from "@/lib/utils";
import { COST_PARTS, COVERED_FILL } from "./cost-parts";
import { formatMoney } from "@/lib/video-pricing/src/format";
import type { CostScale } from "@/lib/video-pricing/src/scale";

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
  const total = row.total ?? 0;
  const charges = chargesOf(row);
  const drawn = drawnParts(row);
  const parts = COST_PARTS.filter((part) => drawn.includes(part.id));

  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        delay={150}
        closeOnClick
        render={<span />}
        aria-hidden="true"
        className="relative flex h-7 w-full items-center"
      >
        {total > 0 && (
          <span
            className="@container/bar block h-3.5 transition-[width] duration-250 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none"
            style={{ width: `max(${scale.position(total)}%, 3px)` }}
          >
            <span className="flex h-full overflow-hidden rounded-r-[2px] @min-[0.75rem]/bar:gap-px @min-[1.5rem]/bar:gap-0.5 @min-[1.5rem]/bar:rounded-r-[4px]">
              {parts.map((part) => (
                <span
                  key={part.id}
                  className={cn("h-full min-w-px basis-0", part.fill)}
                  style={{ flexGrow: Math.round((row.breakdown[part.id] / charges) * 10_000) }}
                />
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
  const parts = COST_PARTS.filter(({ id }) => row.breakdown[id] !== 0).map((part) => {
    const amount = row.breakdown[part.id];
    return amount < 0
      ? { ...part, amount, label: "Covered by the plan, after its fee", fill: COVERED_FILL }
      : { ...part, amount };
  });
  return parts.length > 0 ? parts : [{ ...COST_PARTS[0], amount: 0 }];
}

export function PartMark({ fill }: { fill: string }) {
  return <span aria-hidden="true" className={cn("size-2.5 shrink-0 rounded-[3px]", fill)} />;
}
