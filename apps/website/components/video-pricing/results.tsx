"use client";

import { useId, useRef } from "react";
import { Tooltip } from "@base-ui/react/tooltip";
import type { BackendEstimate, BackendId } from "@/lib/video-pricing/src/model";
import { cn } from "@/lib/utils";
import { PartMark } from "./cost-bar";
import { COST_PARTS, COVERED_FILL, chargesOf } from "./cost-parts";
import { formatTick } from "./format";
import { HostRow, ROW_GRID, type FlatRateOffer } from "./host-row";
import { costScale, type CostScale } from "./scale";
import { useReorderMotion } from "./use-reorder-motion";

const GROUPS = [
  {
    id: "adaptive",
    title: "Hosts that encode and adapt quality",
    description: "Each viewer gets the bitrate their connection can carry.",
  },
  {
    id: "file",
    title: "Object storage that serves the uploaded file",
    description: "One mp4 at one bitrate, the same for every viewer.",
  },
] as const;

function labelledTicks(ticks: number[]): number[] {
  const every = Math.ceil(ticks.length / 5);
  return ticks.filter((_, index) => (ticks.length - 1 - index) % every === 0);
}

export function cheapestFirst(rows: BackendEstimate[]): BackendEstimate[] {
  return [...rows].sort(
    (a, b) => (a.total ?? Number.POSITIVE_INFINITY) - (b.total ?? Number.POSITIVE_INFINITY),
  );
}

export function Results({
  rows,
  offers,
  flatRate,
  onUseFlatRate,
}: {
  rows: BackendEstimate[];
  offers: Partial<Record<BackendId, FlatRateOffer>>;
  flatRate: boolean;
  onUseFlatRate: () => void;
}) {
  const priced = rows.filter((row) => row.total !== null);
  const scale = costScale(
    Math.max(...priced.map((row) => Math.max(row.total ?? 0, chargesOf(row)))),
  );
  const hasCovered = priced.some((row) => row.breakdown.plan < 0);
  const shown = COST_PARTS.filter((part) => priced.some((row) => row.breakdown[part.id] > 0));

  return (
    <Tooltip.Provider>
      <div className="mt-6 flex flex-col gap-2">
        <ul
          role="list"
          aria-label="Bar colors"
          className="flex flex-wrap gap-x-5 gap-y-1.5 text-[13px] text-body"
        >
          {shown.map((part) => (
            <li key={part.id} className="flex items-center gap-2">
              <PartMark fill={part.fill} />
              {part.label}
            </li>
          ))}
          {hasCovered && (
            <li className="flex items-center gap-2">
              <PartMark fill={COVERED_FILL} />
              Usage the plan covers
            </li>
          )}
        </ul>
        <p className="text-[13px] leading-[1.5] text-pretty text-muted-foreground">
          Bars use a log scale: each gridline is ten times the one before it. The colors split a bar
          by each part&apos;s share of the cost. Open a row to see its arithmetic.
        </p>
      </div>
      {GROUPS.map((group) => (
        <HostGroup
          key={group.id}
          title={group.title}
          description={group.description}
          rows={cheapestFirst(rows.filter((row) => row.group === group.id))}
          scale={scale}
          offers={offers}
          flatRate={flatRate}
          onUseFlatRate={onUseFlatRate}
        />
      ))}
    </Tooltip.Provider>
  );
}

function HostGroup({
  title,
  description,
  rows,
  scale,
  offers,
  flatRate,
  onUseFlatRate,
}: {
  title: string;
  description: string;
  rows: BackendEstimate[];
  scale: CostScale;
  offers: Partial<Record<BackendId, FlatRateOffer>>;
  flatRate: boolean;
  onUseFlatRate: () => void;
}) {
  const id = useId();
  const list = useRef<HTMLUListElement>(null);
  useReorderMotion(list, rows.map((row) => row.id).join());

  return (
    <section aria-labelledby={id} className="mt-8">
      <h3 id={id} className="text-[16px] font-semibold text-balance text-foreground">
        {title}
      </h3>
      <p className="mt-0.5 text-[14px] text-muted-foreground @2xl:text-[13.5px]">{description}</p>
      <div
        aria-hidden="true"
        className={cn(
          ROW_GRID,
          "mt-3 items-end pb-1.5 text-[12.5px] leading-[1.3] text-muted-foreground",
        )}
      >
        <span className="relative col-span-3 h-4 tabular-nums @2xl:col-span-1 @2xl:col-start-2">
          {labelledTicks(scale.ticks).map((tick, index, labelled) => (
            <span
              key={tick}
              className={cn(
                "absolute bottom-0",
                index === labelled.length - 1 ? "-translate-x-full" : "-translate-x-1/2",
              )}
              style={{ left: `${scale.position(tick)}%` }}
            >
              {formatTick(tick)}
            </span>
          ))}
        </span>
        <span className="text-right whitespace-nowrap @max-2xl:hidden">A month</span>
        <span className="text-right whitespace-nowrap @max-2xl:hidden">Per student</span>
        <span className="text-right whitespace-nowrap @max-2xl:hidden">Per 1,000 min</span>
      </div>
      <ul ref={list} role="list" className="border-b border-line">
        {rows.map((row) => (
          <HostRow
            key={row.id}
            row={row}
            scale={scale}
            flatRate={flatRate}
            offer={offers[row.id] ?? null}
            onUseFlatRate={onUseFlatRate}
          />
        ))}
      </ul>
    </section>
  );
}
