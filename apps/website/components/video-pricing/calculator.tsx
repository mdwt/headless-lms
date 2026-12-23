"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Link2 } from "lucide-react";
import { estimate, type BackendEstimate, type BackendId } from "@/lib/video-pricing/src/model";
import { PRICES_AS_OF } from "@/lib/video-pricing/src/prices";
import { SCENARIOS } from "@/lib/video-pricing/src/scenarios";
import { cn } from "@/lib/utils";
import { Assumptions } from "./assumptions";
import { FieldGroup, QuantityField } from "./fields";
import { formatDate, formatHours, formatMoney, formatNumber } from "./format";
import type { FlatRateOffer } from "./host-row";
import { Results, cheapestFirst } from "./results";
import {
  LIMITS,
  changeLibrary,
  fromScenario,
  matchingScenario,
  toInputs,
  type CalculatorState,
} from "./state";
import { useCalculatorState } from "./use-calculator-state";

const VIDEO_STOPS = [
  0, 10, 20, 30, 50, 75, 100, 150, 200, 300, 400, 500, 750, 1_000, 1_500, 2_000, 3_000, 5_000,
  7_500, 10_000, 15_000, 20_000, 30_000, 50_000, 75_000, 100_000,
];
const LENGTH_STOPS = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 30, 40, 50, 60, 75, 90, 120,
];
const STUDENT_STOPS = [
  0, 10, 25, 50, 100, 200, 300, 500, 750, 1_000, 1_500, 2_000, 2_500, 3_500, 5_000, 7_500, 10_000,
  15_000, 20_000, 30_000, 50_000, 75_000, 100_000, 200_000, 300_000, 500_000,
];
const WATCHED_STOPS = [
  0, 5, 10, 15, 20, 30, 45, 60, 75, 90, 105, 120, 150, 180, 240, 300, 360, 480, 600,
];
const WEEKS_PER_MONTH = 52 / 12;

function flatRateOffers(
  state: CalculatorState,
  rows: BackendEstimate[],
): Partial<Record<BackendId, FlatRateOffer>> {
  if (state.cloudFrontBilling === "flat-rate") {
    return {};
  }
  const flat = estimate({ ...toInputs(state), cloudFrontBilling: "flat-rate" });
  const offers: Partial<Record<BackendId, FlatRateOffer>> = {};
  for (const row of rows) {
    const other = flat.find((entry) => entry.id === row.id);
    if (other?.plan && other.total !== null && row.total !== null && other.total < row.total) {
      if (row.id === "s3-cloudfront" || row.id === "mediaconvert") {
        offers[row.id] = { total: other.total, plan: other.plan };
      }
    }
  }
  return offers;
}

export function VideoPricingCalculator() {
  const { state, setState, link } = useCalculatorState();
  const rows = useMemo(() => estimate(toInputs(state)), [state]);
  const offers = useMemo(() => flatRateOffers(state, rows), [state, rows]);
  const preset = matchingScenario(state);
  const weekly = Math.round(state.minutesPerStudent / WEEKS_PER_MONTH);
  const adaptive = cheapestFirst(rows.filter((row) => row.group === "adaptive"))[0];
  const file = cheapestFirst(rows.filter((row) => row.group === "file"))[0];

  return (
    <div className="not-prose @container mb-8 leading-[1.4]">
      <div className="rounded-[14px] bg-surface-2 ring-1 ring-line">
        <div
          role="group"
          aria-label="Start from an example"
          className="grid grid-cols-2 gap-2 border-b border-line p-4 @2xl:grid-cols-4 @2xl:px-6 @2xl:py-5"
        >
          {SCENARIOS.map((scenario) => (
            <button
              key={scenario.id}
              type="button"
              aria-pressed={preset === scenario.id}
              onClick={() => setState(fromScenario(scenario))}
              className="flex cursor-pointer flex-col rounded-[9px] bg-raised px-3 py-2.5 text-left ring-1 ring-line outline-none focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring active:scale-[0.98] aria-pressed:ring-[1.5px] aria-pressed:ring-foreground motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out pointer-fine:hover:not-aria-pressed:ring-line-strong"
            >
              <span className="text-[14px] font-medium text-foreground">{scenario.name}</span>
              <span className="mt-0.5 max-w-28 text-[12.5px] text-balance leading-[1.4] text-muted-foreground tabular-nums">
                {scenario.description}
              </span>
            </button>
          ))}
        </div>

        <div className="grid gap-x-12 gap-y-7 px-4 py-5 @2xl:grid-cols-2 @2xl:px-6 @2xl:py-6">
          <FieldGroup
            title="Your library"
            summary={`${formatHours(state.videos * state.averageMinutes)} of video`}
          >
            <QuantityField
              label="Videos"
              name="videos"
              value={state.videos}
              limit={LIMITS.videos}
              stops={VIDEO_STOPS}
              onChange={(videos) => setState(changeLibrary(state, { videos }))}
            />
            <QuantityField
              label="Average length"
              name="average-minutes"
              value={state.averageMinutes}
              unit="min"
              limit={LIMITS.averageMinutes}
              stops={LENGTH_STOPS}
              onChange={(averageMinutes) => setState(changeLibrary(state, { averageMinutes }))}
            />
          </FieldGroup>
          <FieldGroup
            title="Your students"
            summary={`About ${formatNumber(weekly)} min a week each`}
          >
            <QuantityField
              label="Active students a month"
              name="students"
              value={state.students}
              limit={LIMITS.students}
              stops={STUDENT_STOPS}
              onChange={(students) => setState({ ...state, students })}
            />
            <QuantityField
              label="Each watches a month"
              name="minutes-per-student"
              value={state.minutesPerStudent}
              unit="min"
              limit={LIMITS.minutesPerStudent}
              stops={WATCHED_STOPS}
              onChange={(minutesPerStudent) => setState({ ...state, minutesPerStudent })}
            />
          </FieldGroup>
        </div>

        <Assumptions state={state} onChange={setState} />
      </div>

      <dl className="mt-6 grid grid-cols-2 gap-x-6">
        <Answer label="Cheapest adaptive host" row={adaptive} />
        <Answer label="Cheapest file storage" row={file} />
      </dl>
      <Announcement adaptive={adaptive} file={file} />

      <Results
        rows={rows}
        offers={offers}
        flatRate={state.cloudFrontBilling === "flat-rate"}
        onUseFlatRate={() => setState({ ...state, cloudFrontBilling: "flat-rate" })}
      />

      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <p className="text-[13px] leading-[1.5] text-pretty text-muted-foreground">
          Prices as published on <time dateTime={PRICES_AS_OF}>{formatDate(PRICES_AS_OF)}</time>, in
          US dollars before tax.
        </p>
        <CopyLink link={link} />
      </div>
    </div>
  );
}

function Answer({ label, row }: { label: string; row: BackendEstimate }) {
  return (
    <div className="flex flex-col">
      <dt className="text-[13.5px] leading-[1.4] text-muted-foreground">{label}</dt>
      <dd className="mt-1 flex flex-col">
        <span className="text-[26px] leading-[1.15] font-semibold tracking-[-0.03em] text-foreground @2xl:text-[32px]">
          {row.total === null ? "No published price" : formatMoney(row.total)}
        </span>
        <span className="mt-1 text-[14px] text-body">{row.name}</span>
      </dd>
    </div>
  );
}

function Announcement({ adaptive, file }: { adaptive: BackendEstimate; file: BackendEstimate }) {
  const describe = (row: BackendEstimate) =>
    row.total === null ? "no published price" : `${row.name}, ${formatMoney(row.total)} a month`;
  const message = `Cheapest adaptive host: ${describe(adaptive)}. Cheapest file storage: ${describe(file)}.`;
  const [spoken, setSpoken] = useState(message);

  useEffect(() => {
    const timer = setTimeout(() => setSpoken(message), 700);
    return () => clearTimeout(timer);
  }, [message]);

  return (
    <p role="status" className="sr-only">
      {spoken}
    </p>
  );
}

function CopyLink({ link }: { link: () => string }) {
  const [result, setResult] = useState<"idle" | "copied" | "failed">("idle");

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link());
      setResult("copied");
    } catch {
      setResult("failed");
    }
    setTimeout(() => setResult("idle"), 2500);
  };

  const Icon = result === "copied" ? Check : Link2;
  const text = {
    idle: "Copy link to this estimate",
    copied: "Link copied",
    failed: "Copy it from the address bar",
  }[result];

  return (
    <button
      type="button"
      onClick={copy}
      className={cn(
        "inline-flex min-h-11 min-w-56 cursor-pointer items-center justify-center gap-2 rounded-[8px] bg-raised py-2 pr-3.5 pl-3 text-[14px] font-medium text-foreground ring-1 ring-line-strong outline-none focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring active:scale-[0.98] motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out @2xl:min-h-9 @2xl:text-[13.5px] pointer-fine:hover:bg-surface",
      )}
    >
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      <span aria-live="polite">{text}</span>
    </button>
  );
}
