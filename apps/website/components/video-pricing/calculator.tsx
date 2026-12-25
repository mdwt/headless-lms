"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Check, Link2 } from "lucide-react";
import {
  formatDate,
  formatHours,
  formatList,
  formatMoney,
  formatNumber,
} from "../../lib/video-pricing/src/format";
import {
  billingOffers,
  headlineOf,
  type BillingOffer,
  type Headline,
} from "../../lib/video-pricing/src/headline";
import { BILLING_ACTIONS } from "../../lib/video-pricing/src/labels";
import { estimate } from "../../lib/video-pricing/src/model";
import { PRICES_AS_OF } from "../../lib/video-pricing/src/prices";
import { SCENARIOS } from "../../lib/video-pricing/src/scenarios";
import { Assumptions } from "./assumptions";
import { FieldGroup, QuantityField } from "./fields";
import { Results } from "./results";
import {
  LIMITS,
  changeLibrary,
  fromScenario,
  matchingScenario,
  toInputs,
} from "../../lib/video-pricing/src/state";
import { WAIT_FOR_ADDRESS } from "../../lib/video-pricing/src/waiting";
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

const neverChanges = () => () => {};

export function VideoPricingCalculator() {
  const { state, addressRead, openedFromLink, setState, link } = useCalculatorState();
  const prerendered = useSyncExternalStore(
    neverChanges,
    () => false,
    () => true,
  );
  const root = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => estimate(toInputs(state)), [state]);
  const offers = useMemo(() => billingOffers(toInputs(state), rows), [state, rows]);
  const preset = matchingScenario(state);
  const weekly = Math.round(state.minutesPerStudent / WEEKS_PER_MONTH);
  const adaptive = headlineOf(
    rows.filter((row) => row.group === "adaptive"),
    offers,
  );
  const file = headlineOf(
    rows.filter((row) => row.group === "file"),
    offers,
  );
  const applyOffer = ({ billing }: BillingOffer) =>
    setState({ ...state, cloudFrontBilling: billing });

  useLayoutEffect(() => {
    if (addressRead) {
      root.current?.removeAttribute("data-waiting");
    }
  }, [addressRead]);

  return (
    <div
      ref={root}
      suppressHydrationWarning
      className="group/estimate not-prose @container relative mb-8 leading-[1.4]"
    >
      {prerendered && <script dangerouslySetInnerHTML={{ __html: WAIT_FOR_ADDRESS }} />}
      <div className="rounded-[14px] bg-surface-2 ring-1 ring-line group-data-waiting/estimate:*:invisible">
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
              className="flex cursor-pointer flex-col rounded-[9px] bg-raised px-3 py-2.5 text-left ring-1 ring-line focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring active:scale-[0.98] aria-pressed:ring-[1.5px] aria-pressed:ring-foreground motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out pointer-fine:hover:not-aria-pressed:ring-line-strong"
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

      <div
        key={openedFromLink ? "link" : "example"}
        className="group-data-waiting/estimate:invisible"
      >
        <noscript>
          <p className="mt-5 text-[14px] leading-[1.5] text-body">
            This is the growing school example. The calculator needs JavaScript to change it or to
            open a shared estimate.
          </p>
        </noscript>
        <dl className="mt-7 grid gap-x-12 gap-y-6 @2xl:grid-cols-2">
          <Answer kind="adaptive host" headline={adaptive} onUseOffer={applyOffer} />
          <Answer kind="file storage" headline={file} onUseOffer={applyOffer} />
        </dl>
        <Announcement adaptive={adaptive} file={file} />

        <Results
          rows={rows}
          offers={offers}
          billing={state.cloudFrontBilling}
          onUseOffer={applyOffer}
        />

        <div className="mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <p className="text-[13px] leading-[1.5] text-pretty text-muted-foreground">
            Prices as published on <time dateTime={PRICES_AS_OF}>{formatDate(PRICES_AS_OF)}</time>,
            in US dollars before tax.
          </p>
          <CopyLink link={link} />
        </div>
      </div>
      <p className="absolute top-4 left-4 text-[14px] text-muted-foreground not-in-data-waiting:hidden motion-safe:animate-in motion-safe:fade-in-0 motion-safe:fill-mode-both motion-safe:delay-500 @2xl:left-6">
        Reading the estimate in this link.
      </p>
    </div>
  );
}

const CHOSEN_BILLING = {
  "flat-rate": " without a CloudFront plan",
  "pay-as-you-go": " with CloudFront on a flat-rate plan",
};

const OFFERED_BILLING = {
  "flat-rate": (plan: string | null) => `costs less on CloudFront's flat-rate ${plan} plan`,
  "pay-as-you-go": () => "costs less with CloudFront on pay as you go",
};

function labelOf(kind: string, { cheaperOffer }: Headline): string {
  return `Cheapest ${kind}${cheaperOffer ? CHOSEN_BILLING[cheaperOffer.billing] : ""}`;
}

function offerOf({ name, billing, plan }: BillingOffer): string {
  return `${name} ${OFFERED_BILLING[billing](plan)}`;
}

function Answer({
  kind,
  headline,
  onUseOffer,
}: {
  kind: string;
  headline: Headline;
  onUseOffer: (offer: BillingOffer) => void;
}) {
  const answer = useRef<HTMLElement>(null);
  const { names, total, cheaperOffer } = headline;

  return (
    <div className="flex flex-col">
      <dt className="text-[14px] leading-[1.4] text-muted-foreground @2xl:text-[13.5px]">
        {labelOf(kind, headline)}
      </dt>
      <dd
        ref={answer}
        tabIndex={-1}
        className="mt-1 flex flex-col rounded-[6px] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
      >
        <span className="text-[32px] leading-[1.15] font-semibold tracking-[-0.03em] text-foreground">
          {total === null ? "No published price" : formatMoney(total)}
        </span>
        <span className="mt-1 text-[15px] text-pretty text-body @2xl:text-[14px]">
          {formatList(names)}
        </span>
        {cheaperOffer && (
          <>
            <span className="mt-3 text-[15px] leading-[1.5] text-pretty text-body @2xl:text-[14px]">
              {offerOf(cheaperOffer)}:{" "}
              <span className="font-semibold text-foreground">
                {formatMoney(cheaperOffer.total)}
              </span>{" "}
              a month.
            </span>
            <button
              type="button"
              onClick={() => {
                answer.current?.focus();
                onUseOffer(cheaperOffer);
              }}
              className="mt-2.5 inline-flex min-h-11 cursor-pointer items-center self-start rounded-[8px] bg-raised px-3 py-1.5 text-[14px] font-medium text-foreground ring-1 ring-line-strong focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring active:scale-[0.98] motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out @2xl:min-h-9 @2xl:text-[13.5px] pointer-fine:hover:bg-surface"
            >
              {BILLING_ACTIONS[cheaperOffer.billing]}
            </button>
          </>
        )}
      </dd>
    </div>
  );
}

function sentenceOf(kind: string, headline: Headline): string {
  const { names, total, cheaperOffer } = headline;
  const answer =
    total === null ? "no published price" : `${formatList(names)}, ${formatMoney(total)} a month`;
  const plan = cheaperOffer
    ? ` ${offerOf(cheaperOffer)}: ${formatMoney(cheaperOffer.total)} a month.`
    : "";
  return `${labelOf(kind, headline)}: ${answer}.${plan}`;
}

function Announcement({ adaptive, file }: { adaptive: Headline; file: Headline }) {
  const message = `${sentenceOf("adaptive host", adaptive)} ${sentenceOf("file storage", file)}`;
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
      className="inline-flex min-h-11 min-w-56 cursor-pointer items-center justify-center gap-2 rounded-[8px] bg-raised py-2 pr-3.5 pl-3 text-[14px] font-medium text-foreground ring-1 ring-line-strong focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring active:scale-[0.98] motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out @2xl:min-h-9 @2xl:text-[13.5px] pointer-fine:hover:bg-surface"
    >
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      <span aria-live="polite">{text}</span>
    </button>
  );
}
