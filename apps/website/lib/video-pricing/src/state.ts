import type { PricingInputs } from "./model";
import { SCENARIOS, type Scenario, type ScenarioId } from "./scenarios";

export const NEW_MINUTES_PERCENT = 5;

export type NewMinutes =
  { from: "library" } | { from: "preset"; minutes: number } | { from: "reader"; minutes: number };

export interface CalculatorState {
  videos: number;
  averageMinutes: number;
  students: number;
  minutesPerStudent: number;
  newMinutes: NewMinutes;
  southeastAsia: number;
  southAmerica: number;
  uploadMbps: number;
  cloudFrontBilling: PricingInputs["cloudFrontBilling"];
}

export interface Limit {
  min: number;
  max: number;
  decimals: number;
}

export const LIMITS = {
  videos: { min: 0, max: 1_000_000, decimals: 0 },
  averageMinutes: { min: 0, max: 600, decimals: 1 },
  students: { min: 0, max: 10_000_000, decimals: 0 },
  minutesPerStudent: { min: 0, max: 10_000, decimals: 0 },
  newMinutes: { min: 0, max: 10_000_000, decimals: 0 },
  share: { min: 0, max: 100, decimals: 0 },
  uploadMbps: { min: 0.5, max: 100, decimals: 1 },
} satisfies Record<string, Limit>;

export function within(value: number, limit: Limit): number {
  const scale = 10 ** limit.decimals;
  const rounded = Math.round(value * scale) / scale;
  return Math.min(limit.max, Math.max(limit.min, rounded));
}

export function shareOfLibrary(state: Pick<CalculatorState, "videos" | "averageMinutes">): number {
  return within(
    (state.videos * state.averageMinutes * NEW_MINUTES_PERCENT) / 100,
    LIMITS.newMinutes,
  );
}

export function newMinutesOf(state: CalculatorState): number {
  return state.newMinutes.from === "library" ? shareOfLibrary(state) : state.newMinutes.minutes;
}

export function toInputs(state: CalculatorState): PricingInputs {
  return {
    videos: state.videos,
    averageMinutes: state.averageMinutes,
    students: state.students,
    minutesPerStudent: state.minutesPerStudent,
    newMinutesPerMonth: newMinutesOf(state),
    viewers: {
      northAmericaEurope: 100 - state.southeastAsia - state.southAmerica,
      southeastAsia: state.southeastAsia,
      southAmerica: state.southAmerica,
    },
    uploadMbps: state.uploadMbps,
    cloudFrontBilling: state.cloudFrontBilling,
  };
}

export function fromScenario({ inputs }: Scenario): CalculatorState {
  const minutes = inputs.newMinutesPerMonth;
  return {
    videos: inputs.videos,
    averageMinutes: inputs.averageMinutes,
    students: inputs.students,
    minutesPerStudent: inputs.minutesPerStudent,
    newMinutes:
      minutes === shareOfLibrary(inputs) ? { from: "library" } : { from: "preset", minutes },
    southeastAsia: inputs.viewers.southeastAsia,
    southAmerica: inputs.viewers.southAmerica,
    uploadMbps: inputs.uploadMbps,
    cloudFrontBilling: inputs.cloudFrontBilling,
  };
}

const DEFAULT_SCENARIO: ScenarioId = "growing-school";

export const DEFAULT_STATE: CalculatorState = fromScenario(
  SCENARIOS.find((scenario) => scenario.id === DEFAULT_SCENARIO) ?? SCENARIOS[0],
);

export function matchingScenario(state: CalculatorState): ScenarioId | null {
  const inputs = JSON.stringify(toInputs(state));
  return (
    SCENARIOS.find((scenario) => JSON.stringify(toInputs(fromScenario(scenario))) === inputs)?.id ??
    null
  );
}

export function changeLibrary(
  state: CalculatorState,
  change: Partial<Pick<CalculatorState, "videos" | "averageMinutes">>,
): CalculatorState {
  return {
    ...state,
    ...change,
    newMinutes: state.newMinutes.from === "reader" ? state.newMinutes : { from: "library" },
  };
}

const PARAMS = {
  videos: "videos",
  averageMinutes: "length",
  students: "students",
  minutesPerStudent: "watched",
  newMinutes: "new",
  newMinutesFrom: "newfrom",
  southeastAsia: "sea",
  southAmerica: "sa",
  uploadMbps: "mbps",
  cloudFrontBilling: "cloudfront",
} as const;

export const PARAM_NAMES: string[] = Object.values(PARAMS);

const FROM_EXAMPLE = "example";

export function hasEstimate(search: string): boolean {
  const params = new URLSearchParams(search);
  return PARAM_NAMES.some((name) => params.has(name));
}

function readNumber(params: URLSearchParams, name: string, limit: Limit, fallback: number): number {
  const raw = params.get(name);
  const value = Number(raw);
  return raw === null || raw.trim() === "" || !Number.isFinite(value)
    ? fallback
    : within(value, limit);
}

export function readState(search: string): CalculatorState {
  const params = new URLSearchParams(search);
  const number = (name: string, limit: Limit, fallback: number) =>
    readNumber(params, name, limit, fallback);
  const minutes = number(PARAMS.newMinutes, LIMITS.newMinutes, -1);
  const southeastAsia = number(PARAMS.southeastAsia, LIMITS.share, DEFAULT_STATE.southeastAsia);
  return {
    videos: number(PARAMS.videos, LIMITS.videos, DEFAULT_STATE.videos),
    averageMinutes: number(
      PARAMS.averageMinutes,
      LIMITS.averageMinutes,
      DEFAULT_STATE.averageMinutes,
    ),
    students: number(PARAMS.students, LIMITS.students, DEFAULT_STATE.students),
    minutesPerStudent: number(
      PARAMS.minutesPerStudent,
      LIMITS.minutesPerStudent,
      DEFAULT_STATE.minutesPerStudent,
    ),
    newMinutes:
      minutes < 0
        ? { from: "library" }
        : {
            from: params.get(PARAMS.newMinutesFrom) === FROM_EXAMPLE ? "preset" : "reader",
            minutes,
          },
    southeastAsia,
    southAmerica: Math.min(
      100 - southeastAsia,
      number(PARAMS.southAmerica, LIMITS.share, DEFAULT_STATE.southAmerica),
    ),
    uploadMbps: number(PARAMS.uploadMbps, LIMITS.uploadMbps, DEFAULT_STATE.uploadMbps),
    cloudFrontBilling:
      params.get(PARAMS.cloudFrontBilling) === "flat-rate" ? "flat-rate" : "pay-as-you-go",
  };
}

export function writeState(state: CalculatorState, search: string): string {
  const params = new URLSearchParams(search);
  for (const name of PARAM_NAMES) {
    params.delete(name);
  }
  params.set(PARAMS.videos, String(state.videos));
  params.set(PARAMS.averageMinutes, String(state.averageMinutes));
  params.set(PARAMS.students, String(state.students));
  params.set(PARAMS.minutesPerStudent, String(state.minutesPerStudent));
  if (state.newMinutes.from !== "library") {
    params.set(PARAMS.newMinutes, String(state.newMinutes.minutes));
  }
  if (state.newMinutes.from === "preset") {
    params.set(PARAMS.newMinutesFrom, FROM_EXAMPLE);
  }
  params.set(PARAMS.southeastAsia, String(state.southeastAsia));
  params.set(PARAMS.southAmerica, String(state.southAmerica));
  params.set(PARAMS.uploadMbps, String(state.uploadMbps));
  params.set(PARAMS.cloudFrontBilling, state.cloudFrontBilling);
  return params.toString();
}
