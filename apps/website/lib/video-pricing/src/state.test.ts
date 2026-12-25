import { describe, expect, it } from "vitest";
import { SCENARIOS, type ScenarioId } from "./scenarios";
import {
  changeLibrary,
  fromScenario,
  newMinutesOf,
  readState,
  toInputs,
  writeState,
  type CalculatorState,
} from "./state";

function preset(id: ScenarioId): CalculatorState {
  const scenario = SCENARIOS.find((entry) => entry.id === id);
  if (!scenario) {
    throw new Error(`No scenario ${id}`);
  }
  return fromScenario(scenario);
}

function reload(state: CalculatorState): CalculatorState {
  return readState(writeState(state, ""));
}

describe("the estimate in the address", () => {
  it("comes back as it was for every example", () => {
    for (const { id } of SCENARIOS) {
      expect(reload(preset(id)), id).toEqual(preset(id));
    }
  });

  it("returns new video to 5% of an edited library before and after a reload", () => {
    for (const { id } of SCENARIOS) {
      const change = { videos: 4_000, averageMinutes: 10 };
      const before = changeLibrary(preset(id), change);
      const after = changeLibrary(reload(preset(id)), change);
      expect(newMinutesOf(before), id).toBe(2_000);
      expect(toInputs(after), id).toEqual(toInputs(before));
    }
  });

  it("keeps new video that the reader typed when the library changes after a reload", () => {
    const typed: CalculatorState = {
      ...preset("large-academy"),
      newMinutes: { from: "reader", minutes: 1_234 },
    };
    const after = changeLibrary(reload(typed), { videos: 4_000 });
    expect(newMinutesOf(after)).toBe(1_234);
  });

  it("drops its own parameters and keeps the others when it writes", () => {
    const search = writeState(preset("large-academy"), "utm=a");
    expect(new URLSearchParams(writeState(preset("solo-creator"), search)).get("utm")).toBe("a");
    expect(readState(writeState(preset("solo-creator"), search))).toEqual(preset("solo-creator"));
  });
});
