"use client";

import { Tooltip } from "@base-ui/react/tooltip";
import type { BackendEstimate } from "@/lib/video-pricing/src/model";
import { cn } from "@/lib/utils";
import { COST_PARTS, COVERED_FILL, chargesOf } from "./cost-parts";
import { formatMoney } from "./format";
import type { CostScale } from "./scale";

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
  const end = scale.position(total);
  const covered =
    row.breakdown.plan < 0 ? Math.round((scale.position(charges) - end) * 100) / 100 : 0;
  const parts = COST_PARTS.filter((part) => row.breakdown[part.id] > 0);

  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        delay={150}
        closeOnClick
        render={<span />}
        aria-hidden="true"
        className="relative flex h-7 w-full items-center"
      >
        <span
          className="flex h-3.5 min-w-px gap-0.5 overflow-hidden rounded-r-[4px] transition-[width] duration-250 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none"
          style={{ width: `${end}%` }}
        >
          {total > 0 &&
            parts.map((part) => (
              <span
                key={part.id}
                className={cn("h-full min-w-0.5 basis-0", part.fill)}
                style={{ flexGrow: Math.round((row.breakdown[part.id] / charges) * 10_000) }}
              />
            ))}
        </span>
        {covered > 0 && (
          <span
            className={cn(
              "ml-0.5 h-3.5 rounded-r-[4px] transition-[width] duration-250 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none",
              COVERED_FILL,
            )}
            style={{ width: `calc(${covered}% - 2px)` }}
          />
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
