"use client";

import { useId, useRef, type CSSProperties } from "react";
import { Tooltip } from "@base-ui/react/tooltip";
import { drawnParts } from "@/lib/video-pricing/src/drawn-parts";
import type { FlatRateOffers } from "@/lib/video-pricing/src/headline";
import type { BackendEstimate } from "@/lib/video-pricing/src/model";
import { cn } from "@/lib/utils";
import { PartMark } from "./cost-bar";
import { COST_PARTS } from "./cost-parts";
import { formatMoney, formatRate, formatTicks } from "@/lib/video-pricing/src/format";
import { HostRow, ROW_GRID } from "./host-row";
import { costScale, type CostScale } from "@/lib/video-pricing/src/scale";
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

const DIGIT_REM = 0.575;

function widthOf(texts: string[]): string {
  return `${Math.max(0, ...texts.map((text) => text.length)) * DIGIT_REM}rem`;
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
  offers: FlatRateOffers;
  flatRate: boolean;
  onUseFlatRate: () => void;
}) {
  const priced = rows.filter((row) => row.total !== null);
  const scale = costScale(Math.max(...priced.map((row) => row.total ?? 0)));
  const widths = {
    "--total-width": widthOf(priced.map((row) => formatMoney(row.total ?? 0))),
    "--student-width": widthOf(priced.map((row) => formatRate(row.perStudent, row.total))),
    "--minutes-width": widthOf(
      priced.map((row) => formatRate(row.perThousandMinutesDelivered, row.total)),
    ),
  } as CSSProperties;
  const drawn = new Set(rows.flatMap(drawnParts));
  const shown = COST_PARTS.filter((part) => drawn.has(part.id));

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
        </ul>
        <p className="text-[13px] leading-[1.5] text-pretty text-muted-foreground">
          All bars share one scale, in US dollars a month. Open a row to see its arithmetic.
        </p>
      </div>
      <div style={widths}>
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
      </div>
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
  offers: FlatRateOffers;
  flatRate: boolean;
  onUseFlatRate: () => void;
}) {
  const id = useId();
  const list = useRef<HTMLUListElement>(null);
  useReorderMotion(list, rows.map((row) => row.id).join());

  return (
    <section aria-labelledby={id} className="mt-8">
      <h2 id={id} className="text-[16px] font-semibold text-balance text-foreground">
        {title}
      </h2>
      <p className="mt-0.5 text-[14px] text-muted-foreground @2xl:text-[13.5px]">{description}</p>
      <div
        aria-hidden="true"
        className={cn(
          ROW_GRID,
          "mt-3 items-end pb-1.5 text-[12.5px] leading-[1.3] text-muted-foreground",
        )}
      >
        <span className="relative col-span-3 h-4 tabular-nums @2xl:col-span-1 @2xl:col-start-2">
          <span className="absolute bottom-0 left-0">$0</span>
          {formatTicks(scale.ticks).map((label, index) => {
            const left = scale.position(scale.ticks[index]);
            return (
              <span
                key={label}
                className={cn(
                  "absolute bottom-0",
                  left > 94 ? "-translate-x-full" : "-translate-x-1/2",
                )}
                style={{ left: `${left}%` }}
              >
                {label}
              </span>
            );
          })}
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
