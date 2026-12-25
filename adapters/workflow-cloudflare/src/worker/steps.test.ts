import { describe, expect, it, vi } from "vitest";
import type { AutomationDispatch } from "@headless-lms/core/types";
import type { Callback, CallbackAnswer } from "../protocol.js";
import {
  type CallApi,
  type Steps,
  apiDelaySeconds,
  runAutomation,
  runDelivery,
  runTick,
} from "./steps.js";

function fakeStep() {
  const names: string[] = [];
  const sleeps: number[] = [];
  const step = {
    do: async (name: string, _config: unknown, callback: () => Promise<unknown>) => {
      names.push(name);
      return callback();
    },
    sleep: async (_name: string, ms: number) => {
      sleeps.push(ms);
    },
  } as unknown as Steps;
  return { step, names, sleeps };
}

function api(answer: (call: Callback) => CallbackAnswer<unknown>) {
  const calls: Callback[] = [];
  const callApi = (async (call: Callback) => {
    calls.push(call);
    return answer(call);
  }) as CallApi;
  return { calls, callApi };
}

const dispatch: AutomationDispatch = {
  runId: "run_1",
  orgId: "org_1",
  automationId: "atm_1",
  actions: [
    { type: "sendEmail", input: {} },
    { type: "deliverWebhook", input: {} },
  ],
  event: {
    id: "evt_1",
    type: "entitlement.created",
    orgId: "org_1",
    version: 1,
    occurredAt: "2026-12-25T10:00:00.000Z",
    data: {},
  },
};

describe("runAutomation", () => {
  it("retries a failed action after 5, 25 and 125 seconds, then stops and finalizes as failed", async () => {
    const { step, names, sleeps } = fakeStep();
    const { calls, callApi } = api((call) =>
      call.type === "action"
        ? { ok: false, error: "endpoint responded 500" }
        : { ok: true, result: null },
    );

    await runAutomation(step, callApi, dispatch);

    expect(sleeps).toEqual([5_000, 25_000, 125_000]);
    expect(
      calls
        .filter((call) => call.type === "action")
        .map(({ index, lastAttempt }) => [index, lastAttempt]),
    ).toEqual([
      [0, false],
      [0, false],
      [0, false],
      [0, true],
    ]);
    expect(calls.at(-1)).toEqual({
      type: "finalize",
      dispatch,
      results: [{ index: 0, type: "sendEmail", status: "failed", error: "endpoint responded 500" }],
    });
    expect(new Set(names).size).toBe(names.length);
  });

  it("finalizes as failed when the API never takes an action's call", async () => {
    const { step } = fakeStep();
    const { calls, callApi } = api((call) => {
      if (call.type === "action") {
        throw new Error("status 503");
      }
      return { ok: true, result: null };
    });

    await runAutomation(step, callApi, dispatch);

    expect(calls.at(-1)).toMatchObject({
      type: "finalize",
      results: [{ index: 0, type: "sendEmail", status: "failed" }],
    });
  });

  it("fails the finalize step when the outcome is not recorded, so Cloudflare retries it", async () => {
    const { step } = fakeStep();
    const { callApi } = api((call) =>
      call.type === "action"
        ? { ok: true, result: { index: call.index, type: "x", status: "completed" } }
        : { ok: false, error: "finalize failed" },
    );

    await expect(runAutomation(step, callApi, dispatch)).rejects.toThrow("finalize failed");
  });
});

describe("runDelivery", () => {
  it("tells the API which attempt is the last and errors when it fails too", async () => {
    const { step } = fakeStep();
    const { calls, callApi } = api(() => ({ ok: false, error: "delivery failed" }));

    await expect(
      runDelivery(step, callApi, { orgId: "org_1", deliveryId: "ndl_1" }),
    ).rejects.toThrow("delivery failed");
    expect(calls.map((call) => call.type === "delivery" && call.lastAttempt)).toEqual([
      false,
      false,
      false,
      true,
    ]);
  });
});

describe("runTick", () => {
  const at = "2026-12-25T10:00:00.000Z";

  it("schedules the due jobs and fires the due automations 20 to a call", async () => {
    const { step } = fakeStep();
    const schedules = Array.from({ length: 45 }, (_, i) => ({
      orgId: "org_1",
      automationId: `atm_${i}`,
    }));
    const { calls, callApi } = api((call) =>
      call.type === "due"
        ? { ok: true, result: { jobs: ["a", "b"], schedules } }
        : { ok: true, result: null },
    );
    const scheduleJob = vi.fn(async () => {});

    await runTick(step, callApi, at, scheduleJob);

    expect(scheduleJob.mock.calls).toEqual([["a"], ["b"]]);
    const fired = calls.filter((call) => call.type === "fire");
    expect(fired.map((call) => call.schedules.length)).toEqual([20, 20, 5]);
    expect(fired.flatMap((call) => call.schedules)).toEqual(schedules);
  });

  it("fires the other calls when one fails, and then errors", async () => {
    const { step } = fakeStep();
    const schedules = Array.from({ length: 21 }, (_, i) => ({
      orgId: "org_1",
      automationId: `atm_${i}`,
    }));
    const { calls, callApi } = api((call) => {
      if (call.type === "due") {
        return { ok: true, result: { jobs: [], schedules } };
      }
      return call.type === "fire" && call.schedules.length === 20
        ? { ok: false, error: "fire failed" }
        : { ok: true, result: null };
    });

    await expect(runTick(step, callApi, at, async () => {})).rejects.toThrow("fire failed");
    expect(calls.filter((call) => call.type === "fire")).toHaveLength(2);
  });
});

describe("apiDelaySeconds", () => {
  it("doubles from 5 seconds up to 5 minutes", () => {
    expect([1, 2, 3, 7, 200].map(apiDelaySeconds)).toEqual([5, 10, 20, 300, 300]);
  });
});
