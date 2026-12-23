"use client";

import { useLayoutEffect, useRef } from "react";
import Link from "next/link";
import { Collapsible } from "@base-ui/react/collapsible";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { formatMoney, formatRate } from "../../lib/video-pricing/src/format";
import type { BillingOffer } from "../../lib/video-pricing/src/headline";
import {
  BILLING_ACTIONS,
  offerNote,
  planLabel,
  pricingPages,
} from "../../lib/video-pricing/src/labels";
import type { BackendEstimate, PricingInputs } from "../../lib/video-pricing/src/model";
import type { CostScale } from "../../lib/video-pricing/src/scale";
import { cn } from "../../lib/utils";
import { CostBar, Gridlines, PartMark, partsOf } from "./cost-bar";
import { HIT_AREA } from "./hit-area";

export const ROW_GRID =
  "grid grid-cols-[minmax(0,1fr)_auto_1rem] gap-x-3 @2xl:grid-cols-[10.5rem_minmax(0,1fr)_max(5.75rem,var(--total-width))_max(4.5rem,var(--student-width))_max(5.25rem,var(--minutes-width))_1rem] @2xl:gap-x-4";

export function HostRow({
  row,
  scale,
  billing,
  offer,
  onUseOffer,
}: {
  row: BackendEstimate;
  scale: CostScale;
  billing: PricingInputs["cloudFrontBilling"];
  offer: BillingOffer | null;
  onUseOffer: (offer: BillingOffer) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);

  useLayoutEffect(() => {
    if (returnFocus.current && !offer) {
      returnFocus.current = false;
      trigger.current?.focus();
    }
  }, [offer]);

  const plan = planLabel(row);
  const note = offer && offerNote(offer);

  return (
    <li data-row={row.id} className="border-t border-line bg-background">
      <Collapsible.Root>
        <Collapsible.Trigger
          ref={trigger}
          className={cn(
            ROW_GRID,
            "group w-full cursor-pointer items-center rounded-[6px] py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring @2xl:py-0 pointer-fine:hover:bg-surface-2",
          )}
        >
          <span className="min-w-0 @2xl:py-3">
            <span className="block text-[15px] leading-[1.35] font-medium text-foreground @2xl:text-[14px]">
              {row.name}
              <span className="sr-only">, </span>
            </span>
            {plan && (
              <span className="mt-0.5 block text-[13px] leading-[1.4] text-muted-foreground @2xl:text-[12.5px]">
                {plan}
                <span className="sr-only">, </span>
              </span>
            )}
            {note && (
              <span
                aria-hidden="true"
                className="mt-0.5 block text-[13px] leading-[1.4] text-muted-foreground tabular-nums @2xl:text-[12.5px]"
              >
                {note.shown}
              </span>
            )}
          </span>

          {row.total === null ? (
            <span className="max-w-32 justify-self-end text-right text-[14px] leading-[1.35] font-medium text-foreground @2xl:col-start-3 @2xl:row-start-1 @2xl:text-[13.5px]">
              No published price
            </span>
          ) : (
            <span className="text-right text-[17px] font-semibold text-foreground tabular-nums @2xl:col-start-3 @2xl:row-start-1 @2xl:text-[15px]">
              {formatMoney(row.total)}
              <span className="sr-only"> a month, </span>
            </span>
          )}

          <ChevronDown
            aria-hidden="true"
            className="size-4 text-muted-foreground transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] group-data-panel-open:rotate-180 motion-reduce:transition-none @2xl:col-start-6 @2xl:row-start-1"
          />

          <span className="relative col-span-3 mt-1.5 flex items-center self-stretch @2xl:col-span-1 @2xl:col-start-2 @2xl:row-start-1 @2xl:mt-0">
            {row.total === null ? (
              <span className="text-[13.5px] leading-[1.45] text-body @2xl:py-3 @2xl:text-[13px]">
                {row.note}
              </span>
            ) : (
              <>
                <Gridlines scale={scale} />
                <CostBar row={row} scale={scale} />
              </>
            )}
          </span>

          {row.total !== null && (
            <span className="col-span-3 mt-1 flex gap-x-5 text-[13px] text-muted-foreground tabular-nums @2xl:contents @2xl:text-[13.5px] @2xl:text-body">
              <span className="@2xl:col-start-4 @2xl:row-start-1 @2xl:text-right">
                {formatRate(row.perStudent, row.total)}
                <span className="@2xl:sr-only"> per student</span>
                <span className="sr-only">, </span>
              </span>
              <span className="@2xl:col-start-5 @2xl:row-start-1 @2xl:text-right">
                {formatRate(row.perThousandMinutesDelivered, row.total)}
                <span className="@2xl:sr-only"> per 1,000 min</span>
              </span>
            </span>
          )}
          {note && <span className="sr-only">. {note.spoken}</span>}
        </Collapsible.Trigger>

        <Collapsible.Panel className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] data-ending-style:h-0 data-starting-style:h-0 motion-reduce:transition-none">
          <HostDetails
            row={row}
            billing={billing}
            offer={offer}
            onUseOffer={(chosen) => {
              returnFocus.current = true;
              onUseOffer(chosen);
            }}
          />
        </Collapsible.Panel>
      </Collapsible.Root>
    </li>
  );
}

function HostDetails({
  row,
  billing,
  offer,
  onUseOffer,
}: {
  row: BackendEstimate;
  billing: PricingInputs["cloudFrontBilling"];
  offer: BillingOffer | null;
  onUseOffer: (offer: BillingOffer) => void;
}) {
  return (
    <div className="mb-4 rounded-[12px] bg-surface-2 px-4 py-4 ring-1 ring-line ring-inset @2xl:px-5">
      <ul
        role="list"
        aria-label={`${row.name}, cost by part`}
        className="flex flex-wrap gap-x-5 gap-y-1.5 text-[13.5px] text-body"
      >
        {partsOf(row).map((part) => (
          <li key={part.id} className="flex items-center gap-2">
            <PartMark fill={part.fill} />
            {part.label}
            <span className="font-medium whitespace-nowrap text-foreground tabular-nums">
              {formatMoney(part.amount)}
            </span>
          </li>
        ))}
      </ul>

      <ul
        role="list"
        aria-label={`${row.name}, how the total is calculated`}
        className="mt-4 divide-y divide-line border-y border-line text-[13.5px]"
      >
        {row.steps.map((step) => (
          <li
            key={step.label}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 gap-y-0.5 py-2.5 @2xl:grid-cols-[10rem_minmax(0,1fr)_auto]"
          >
            <span className="font-medium text-foreground">{step.label}</span>
            <span className="row-start-2 leading-[1.55] text-pretty text-body tabular-nums @max-2xl:col-span-2 @2xl:col-start-2 @2xl:row-start-1">
              {step.formula}
            </span>
            <span className="col-start-2 row-start-1 text-right font-medium text-foreground tabular-nums @2xl:col-start-3">
              {formatMoney(step.amount)}
            </span>
          </li>
        ))}
        <li className="flex justify-between gap-4 py-2.5 font-semibold text-foreground">
          Total a month
          <span className="tabular-nums">
            {row.total === null ? "No published price" : formatMoney(row.total)}
          </span>
        </li>
      </ul>

      {row.note && row.total !== null && (
        <p className="mt-3 text-[13.5px] leading-[1.55] text-pretty text-body">{row.note}</p>
      )}

      {offer && (
        <p className="mt-3 text-[13.5px] leading-[1.55] text-pretty text-body">
          {offer.billing === "flat-rate"
            ? `CloudFront's flat-rate ${offer.plan} plan covers this traffic, for ${formatMoney(offer.total)} in all.`
            : `CloudFront pay as you go costs less for this traffic, ${formatMoney(offer.total)} in all.`}{" "}
          <button
            type="button"
            onClick={() => onUseOffer(offer)}
            className={cn(
              HIT_AREA,
              "cursor-pointer rounded-[4px] font-medium text-foreground underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring",
            )}
          >
            {BILLING_ACTIONS[offer.billing]}
          </button>
        </p>
      )}

      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[13.5px] font-medium pointer-coarse:mt-7 pointer-coarse:gap-y-6.5">
        <Link
          href={row.docsPath}
          prefetch={false}
          className={cn(
            HIT_AREA,
            "rounded-[4px] text-foreground underline decoration-line-strong underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring",
          )}
        >
          Setup guide
        </Link>
        {pricingPages(row.id, billing).map((page) => (
          <a
            key={page.url}
            href={page.url}
            target="_blank"
            rel="noreferrer noopener"
            className={cn(
              HIT_AREA,
              "inline-flex items-center gap-1 rounded-[4px] text-foreground underline decoration-line-strong underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring",
            )}
          >
            {page.label}
            <ArrowUpRight aria-hidden="true" className="size-3.5 text-muted-foreground" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        ))}
      </div>
    </div>
  );
}
