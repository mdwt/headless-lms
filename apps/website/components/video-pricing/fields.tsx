"use client";

import { useId, type ReactNode, type Ref } from "react";
import { NumberField } from "@base-ui/react/number-field";
import { Slider } from "@base-ui/react/slider";
import { formatNumber } from "../../lib/video-pricing/src/format";
import { stopAfter, stopAt } from "../../lib/video-pricing/src/scale";
import { within, type Limit } from "../../lib/video-pricing/src/state";
import { cn } from "../../lib/utils";

export function NumberInput({
  id,
  name,
  value,
  unit,
  limit,
  inputRef,
  className,
  onChange,
}: {
  id: string;
  name: string;
  value: number;
  unit?: string;
  limit: Limit;
  inputRef?: Ref<HTMLInputElement>;
  className?: string;
  onChange: (value: number) => void;
}) {
  return (
    <NumberField.Root
      id={id}
      name={name}
      value={value}
      min={limit.min}
      max={limit.max}
      step={1}
      locale="en-US"
      format={{ maximumFractionDigits: limit.decimals }}
      onValueChange={(next) => {
        if (next !== null) {
          onChange(within(next, limit));
        }
      }}
    >
      <NumberField.Group
        className={cn(
          "flex h-10 w-34 items-center rounded-[9px] bg-raised pr-3 ring-1 ring-line-strong focus-within:ring-2 focus-within:ring-ring @2xl:h-9",
          className,
        )}
      >
        <NumberField.Input
          ref={inputRef}
          aria-describedby={unit ? `${id}-unit` : undefined}
          className="h-full min-w-0 flex-1 rounded-[9px] bg-transparent pl-3 text-right text-[16px] font-medium text-foreground tabular-nums outline-none @2xl:text-[14px]"
        />
        {unit && (
          <span id={`${id}-unit`} className="shrink-0 pl-1.5 text-[13px] text-muted-foreground">
            {unit}
          </span>
        )}
      </NumberField.Group>
    </NumberField.Root>
  );
}

export function RangeSlider({
  label,
  value,
  max,
  onChange,
  valueText,
}: {
  label: string;
  value: number;
  max: number;
  onChange: (value: number, steps: number | null) => void;
  valueText: (value: number) => string;
}) {
  return (
    <Slider.Root
      value={value}
      min={0}
      max={max}
      step={1}
      largeStep={5}
      thumbAlignment="edge"
      onValueChange={(next, { reason, event }) => {
        const position = Math.round(next);
        const stepped =
          reason === "input-change" ||
          (reason === "keyboard" && !["Home", "End"].includes((event as KeyboardEvent).key));
        onChange(position, stepped ? position - Math.round(value) || null : null);
      }}
    >
      <Slider.Control className="flex h-11 w-full touch-none items-center select-none @2xl:h-6 @2xl:pointer-coarse:h-11">
        <Slider.Track className="h-1 w-full rounded-full bg-line-strong">
          <Slider.Indicator className="rounded-full bg-foreground" />
          <Slider.Thumb
            aria-label={label}
            getAriaValueText={(_, thumbValue) => valueText(thumbValue)}
            className="size-5 rounded-full bg-raised shadow-sm ring-[1.5px] ring-foreground transition-[scale] duration-150 ease-out has-focus-visible:outline-2 has-focus-visible:outline-offset-3 has-focus-visible:outline-ring data-dragging:scale-110 motion-reduce:transition-none @2xl:size-4 dark:shadow-none"
          />
        </Slider.Track>
      </Slider.Control>
    </Slider.Root>
  );
}

export function QuantityField({
  label,
  name,
  value,
  unit,
  limit,
  stops,
  onChange,
}: {
  label: string;
  name: string;
  value: number;
  unit?: string;
  limit: Limit;
  stops: readonly number[];
  onChange: (value: number) => void;
}) {
  const id = useId();
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="text-[15px] text-body @2xl:text-[14px]">
          {label}
        </label>
        <NumberInput
          id={id}
          name={name}
          value={value}
          unit={unit}
          limit={limit}
          onChange={onChange}
        />
      </div>
      <div className="@2xl:mt-1.5 @2xl:pointer-coarse:mt-0">
        <RangeSlider
          label={label}
          value={stopAt(value, stops)}
          max={stops.length - 1}
          onChange={(index, steps) =>
            onChange(steps === null ? stops[index] : stopAfter(value, stops, steps))
          }
          valueText={(position) => {
            const shown =
              stopAt(value, stops) === position ? value : (stops[Math.round(position)] ?? value);
            return `${formatNumber(shown)}${unit ? ` ${unit}` : ""}`;
          }}
        />
      </div>
    </div>
  );
}

export function FieldGroup({
  title,
  summary,
  children,
}: {
  title: string;
  summary: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-2 @2xl:gap-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <p id={id} className="text-[15px] font-semibold text-foreground">
          {title}
        </p>
        <p className="text-[13.5px] text-muted-foreground tabular-nums">{summary}</p>
      </div>
      {children}
    </div>
  );
}
