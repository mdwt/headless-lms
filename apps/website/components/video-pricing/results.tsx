"use client";

import { useId, useRef, type CSSProperties } from "react";
import { Tooltip } from "@base-ui/react/tooltip";
import { barOf } from "../../lib/video-pricing/src/bar";
import { formatMoney, formatRate, formatTicks } from "../../lib/video-pricing/src/format";
import type { BillingOffer, BillingOffers } from "../../lib/video-pricing/src/headline";
import { COVERED_LABEL, barsCaption, legendLabel } from "../../lib/video-pricing/src/labels";
import type { BackendEstimate, PricingInputs } from "../../lib/video-pricing/src/model";
import { resultsScale, type CostScale } from "../../lib/video-pricing/src/scale";
import { cn } from "../../lib/utils";
import { PartMark } from "./cost-bar";
import { COVERED_FILL, PART_FILLS, PART_ORDER } from "./cost-parts";
import { HostRow, ROW_GRID } from "./host-row";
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
  billing,
  onUseOffer,
}: {
  rows: BackendEstimate[];
  offers: BillingOffers;
  billing: PricingInputs["cloudFrontBilling"];
  onUseOffer: (offer: BillingOffer) => void;
}) {
  const priced = rows.filter((row) => row.total !== null);
  const scale = resultsScale(rows);
  const widths = {
    "--total-width": widthOf(priced.map((row) => formatMoney(row.total ?? 0))),
    "--student-width": widthOf(priced.map((row) => formatRate(row.perStudent, row.total))),
    "--minutes-width": widthOf(
      priced.map((row) => formatRate(row.perThousandMinutesDelivered, row.total)),
    ),
  } as CSSProperties;
  const bars = rows.map((row) => ({ row, segments: barOf(row, scale).segments }));
  const legend = PART_ORDER.flatMap((id) => {
    const drawnBy = bars.filter(({ segments }) => segments.some((segment) => segment.id === id));
    return drawnBy.length > 0
      ? [
          {
            label: legendLabel(
              id,
              drawnBy.map(({ row }) => row),
            ),
            fill: PART_FILLS[id],
          },
        ]
      : [];
  });
  const covered = bars.some(({ segments }) => segments.some((segment) => segment.covered));
  if (covered) {
    legend.push({ label: COVERED_LABEL, fill: COVERED_FILL });
  }

  return (
    <Tooltip.Provider>
      <div className="mt-6 flex flex-col gap-2">
        <ul
          role="list"
          aria-label="Bar colors"
          className="flex flex-wrap gap-x-5 gap-y-1.5 text-[13px] text-body"
        >
          {legend.map((part) => (
            <li key={part.label} className="flex items-center gap-2">
              <PartMark fill={part.fill} />
              {part.label}
            </li>
          ))}
        </ul>
        <p className="text-[13px] leading-[1.5] text-pretty text-muted-foreground">
          {barsCaption(scale, covered)}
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
            billing={billing}
            onUseOffer={onUseOffer}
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
  billing,
  onUseOffer,
}: {
  title: string;
  description: string;
  rows: BackendEstimate[];
  scale: CostScale;
  offers: BillingOffers;
  billing: PricingInputs["cloudFrontBilling"];
  onUseOffer: (offer: BillingOffer) => void;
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
            billing={billing}
            offer={offers[row.id] ?? null}
            onUseOffer={onUseOffer}
          />
        ))}
      </ul>
    </section>
  );
}
