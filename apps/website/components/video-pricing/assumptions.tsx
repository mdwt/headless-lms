"use client";

import { useId, useRef } from "react";
import { Collapsible } from "@base-ui/react/collapsible";
import { ChevronDown } from "lucide-react";
import { cn } from "../../lib/utils";
import { formatNumber } from "../../lib/video-pricing/src/format";
import { NumberInput, RangeSlider } from "./fields";
import { HIT_AREA } from "./hit-area";
import {
  LIMITS,
  NEW_MINUTES_PERCENT,
  newMinutesOf,
  toInputs,
  type CalculatorState,
} from "../../lib/video-pricing/src/state";

const BILLING = [
  { value: "pay-as-you-go", label: "Pay as you go" },
  { value: "flat-rate", label: "Cheapest flat-rate plan" },
] as const;

function describe(state: CalculatorState): string {
  const { viewers } = toInputs(state);
  const places = [
    { label: "North America and Europe", share: viewers.northAmericaEurope },
    { label: "Southeast Asia", share: viewers.southeastAsia },
    { label: "South America", share: viewers.southAmerica },
  ].filter((place) => place.share > 0);
  return [
    `${formatNumber(newMinutesOf(state))} new min a month`,
    places.length === 1
      ? `viewers in ${places[0].label}`
      : `viewers ${places.map((place) => `${place.share}% ${place.label}`).join(", ")}`,
    `${formatNumber(state.uploadMbps)} Mbps uploads`,
    state.cloudFrontBilling === "flat-rate"
      ? "CloudFront on a flat-rate plan"
      : "CloudFront pay as you go",
  ].join("; ");
}

export function Assumptions({
  state,
  onChange,
}: {
  state: CalculatorState;
  onChange: (state: CalculatorState) => void;
}) {
  const id = useId();
  const newMinutes = useRef<HTMLInputElement>(null);
  const { viewers } = toInputs(state);

  return (
    <Collapsible.Root className="border-t border-line">
      <Collapsible.Trigger className="group flex w-full cursor-pointer items-start gap-3 rounded-b-[14px] px-4 py-3.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset @2xl:px-6">
        <span className="min-w-0 flex-1">
          <span className="text-[15px] font-semibold text-foreground @2xl:text-[14px]">
            Assumptions
          </span>
          <span className="mt-0.5 block text-[13.5px] leading-[1.5] text-muted-foreground group-data-panel-open:hidden">
            {describe(state)}
          </span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] group-data-panel-open:rotate-180 motion-reduce:transition-none"
        />
      </Collapsible.Trigger>
      <Collapsible.Panel className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] data-ending-style:h-0 data-starting-style:h-0 motion-reduce:transition-none">
        <div className="grid gap-x-12 gap-y-7 px-4 pt-1 pb-5 @2xl:grid-cols-2 @2xl:px-6 @2xl:pb-6">
          <div>
            <div className="flex items-center justify-between gap-3">
              <label htmlFor={`${id}-new`} className="text-[15px] text-body @2xl:text-[14px]">
                New video a month
              </label>
              <NumberInput
                id={`${id}-new`}
                name="new-minutes"
                inputRef={newMinutes}
                value={newMinutesOf(state)}
                unit="min"
                limit={LIMITS.newMinutes}
                onChange={(minutes) => {
                  if (minutes !== newMinutesOf(state)) {
                    onChange({ ...state, newMinutes: { from: "reader", minutes } });
                  }
                }}
              />
            </div>
            <p className="mt-2 text-[13.5px] leading-[1.5] text-muted-foreground">
              Sets the encoding cost.{" "}
              {state.newMinutes.from === "library" ? (
                `It follows your library at ${NEW_MINUTES_PERCENT}% until you change it.`
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    newMinutes.current?.focus();
                    onChange({ ...state, newMinutes: { from: "library" } });
                  }}
                  className={cn(
                    HIT_AREA,
                    "cursor-pointer rounded-[4px] font-medium text-foreground underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  )}
                >
                  Use {NEW_MINUTES_PERCENT}% of the library
                </button>
              )}
            </p>
          </div>

          <div>
            <div className="flex items-center justify-between gap-3">
              <label htmlFor={`${id}-mbps`} className="text-[15px] text-body @2xl:text-[14px]">
                Upload bitrate
              </label>
              <NumberInput
                id={`${id}-mbps`}
                name="upload-mbps"
                value={state.uploadMbps}
                unit="Mbps"
                limit={LIMITS.uploadMbps}
                onChange={(uploadMbps) => onChange({ ...state, uploadMbps })}
              />
            </div>
            <p className="mt-2 text-[13.5px] leading-[1.5] text-muted-foreground">
              Object storage sends the uploaded file to every viewer. 4 Mbps often suits screen
              recordings and slides.
            </p>
          </div>

          <div role="group" aria-labelledby={`${id}-viewers`}>
            <p id={`${id}-viewers`} className="text-[15px] text-body @2xl:text-[14px]">
              Where viewers are
            </p>
            <div className="mt-2 flex flex-col gap-2">
              <ShareSlider
                label="Southeast Asia"
                name="viewers-southeast-asia"
                share={viewers.southeastAsia}
                onChange={(southeastAsia) =>
                  onChange({
                    ...state,
                    southeastAsia,
                    southAmerica: Math.min(state.southAmerica, 100 - southeastAsia),
                  })
                }
              />
              <ShareSlider
                label="South America"
                name="viewers-south-america"
                share={viewers.southAmerica}
                onChange={(southAmerica) =>
                  onChange({
                    ...state,
                    southAmerica,
                    southeastAsia: Math.min(state.southeastAsia, 100 - southAmerica),
                  })
                }
              />
              <p className="flex justify-between gap-3 border-t border-line pt-2.5 text-[14px] text-body @2xl:text-[13.5px]">
                North America and Europe, the rest
                <span className="font-medium text-foreground tabular-nums">
                  {viewers.northAmericaEurope}%
                </span>
              </p>
            </div>
          </div>

          <fieldset>
            <legend className="text-[15px] text-body @2xl:text-[14px]">CloudFront billing</legend>
            <div className="mt-2 flex flex-col gap-2 @md:flex-row">
              {BILLING.map((option) => (
                <label
                  key={option.value}
                  className={cn(
                    "flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-[9px] bg-raised px-3 py-2 text-center text-[14px] text-body ring-1 ring-line-strong @2xl:min-h-9 @2xl:text-[13.5px]",
                    "has-checked:font-medium has-checked:text-foreground has-checked:ring-[1.5px] has-checked:ring-foreground has-focus-visible:outline-2 has-focus-visible:outline-offset-3 has-focus-visible:outline-ring",
                  )}
                >
                  <input
                    type="radio"
                    name={`${id}-billing`}
                    value={option.value}
                    checked={state.cloudFrontBilling === option.value}
                    onChange={() => onChange({ ...state, cloudFrontBilling: option.value })}
                    className="sr-only"
                  />
                  {option.label}
                </label>
              ))}
            </div>
            <p className="mt-2 text-[13.5px] leading-[1.5] text-muted-foreground">
              Changes both CloudFront rows. A flat-rate plan costs the same wherever viewers are.
            </p>
          </fieldset>
        </div>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

function ShareSlider({
  label,
  name,
  share,
  onChange,
}: {
  label: string;
  name: string;
  share: number;
  onChange: (share: number) => void;
}) {
  const id = useId();
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 @md:grid-cols-[7.5rem_minmax(0,1fr)_auto]">
      <label htmlFor={id} className="text-[15px] text-body @2xl:text-[13.5px]">
        {label}
      </label>
      <NumberInput
        id={id}
        name={name}
        value={share}
        unit="%"
        limit={LIMITS.share}
        className="w-20"
        onChange={(next) => {
          if (next !== share) {
            onChange(next);
          }
        }}
      />
      <div className="col-span-2 @md:col-span-1 @md:col-start-2 @md:row-start-1">
        <RangeSlider
          label={`Viewers in ${label}`}
          value={share}
          max={100}
          onChange={onChange}
          valueText={(value) => `${value}%`}
        />
      </div>
    </div>
  );
}
