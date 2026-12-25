import type { WorkflowStep, WorkflowStepConfig } from "cloudflare:workers";
import type {
  AutomationActionResult,
  AutomationDispatch,
  DeliveryDispatch,
} from "@headless-lms/core/types";
import type { Callback, CallbackAnswer, CallbackResults, Due, DueSchedule } from "../protocol.js";

export const RETRY_DELAYS_SECONDS = [5, 25, 125];
export const SCHEDULES_PER_CALL = 20;

const MAX_API_DELAY_SECONDS = 300;

export const API_UNAVAILABLE_RETRIES = 290;

export function apiDelaySeconds(attempt: number): number {
  return Math.min(5 * 2 ** (attempt - 1), MAX_API_DELAY_SECONDS);
}

const STEP: WorkflowStepConfig = {
  retries: {
    limit: API_UNAVAILABLE_RETRIES,
    delay: ({ ctx }) => apiDelaySeconds(ctx.attempt) * 1000,
  },
  timeout: "20 minutes",
};

export type CallApi = <C extends Callback>(
  call: C,
) => Promise<CallbackAnswer<CallbackResults[C["type"]]>>;

export type Steps = Pick<WorkflowStep, "do" | "sleep">;

async function doStep<T>(step: Steps, name: string, callback: () => Promise<T>): Promise<T> {
  return (await step.do(name, STEP, callback as () => Promise<never>)) as T;
}

export async function callWithRetries<C extends Callback>(
  step: Steps,
  callApi: CallApi,
  name: string,
  callFor: (lastAttempt: boolean) => C,
): Promise<CallbackAnswer<CallbackResults[C["type"]]>> {
  for (let attempt = 0; ; attempt += 1) {
    const delay = RETRY_DELAYS_SECONDS[attempt];
    const answer = await doStep(step, `${name}, attempt ${attempt + 1}`, () =>
      callApi(callFor(delay === undefined)),
    );
    if (answer.ok || delay === undefined) {
      return answer;
    }
    await step.sleep(`${name}, wait ${attempt + 1}`, delay * 1000);
  }
}

async function callUntilDone<C extends Callback>(
  step: Steps,
  callApi: CallApi,
  name: string,
  call: C,
): Promise<CallbackResults[C["type"]]> {
  return doStep(step, name, async () => {
    const answer = await callApi(call);
    if (!answer.ok) {
      throw new Error(answer.error);
    }
    return answer.result;
  });
}

export async function runAutomation(
  step: Steps,
  callApi: CallApi,
  dispatch: AutomationDispatch,
): Promise<void> {
  const results: AutomationActionResult[] = [];
  for (const [index, action] of dispatch.actions.entries()) {
    let result: AutomationActionResult;
    try {
      const answer = await callWithRetries(
        step,
        callApi,
        `action ${index}: ${action.type}`,
        (lastAttempt) => ({ type: "action", dispatch, index, lastAttempt }),
      );
      result = answer.ok
        ? answer.result
        : { index, type: action.type, status: "failed", error: answer.error };
    } catch {
      result = { index, type: action.type, status: "failed" };
    }
    results.push(result);
    if (result.status === "failed") {
      break;
    }
  }
  await callUntilDone(step, callApi, "finalize", { type: "finalize", dispatch, results });
}

export async function runDelivery(
  step: Steps,
  callApi: CallApi,
  delivery: DeliveryDispatch,
): Promise<void> {
  const answer = await callWithRetries(step, callApi, "deliver", (lastAttempt) => ({
    type: "delivery",
    delivery,
    lastAttempt,
  }));
  if (!answer.ok) {
    throw new Error(answer.error);
  }
}

export async function runTick(
  step: Steps,
  callApi: CallApi,
  at: string,
  scheduleJob: (job: string) => Promise<void>,
): Promise<void> {
  const due: Due = await callUntilDone(step, callApi, "due", { type: "due", at });
  const chunks: DueSchedule[][] = [];
  for (let from = 0; from < due.schedules.length; from += SCHEDULES_PER_CALL) {
    chunks.push(due.schedules.slice(from, from + SCHEDULES_PER_CALL));
  }
  const outcomes = await Promise.allSettled([
    ...due.jobs.map((job) =>
      doStep(step, `job ${job}`, async () => {
        await scheduleJob(job);
        return null;
      }),
    ),
    ...chunks.map((schedules, index) =>
      callUntilDone(step, callApi, `fire ${index}`, { type: "fire", at, schedules }),
    ),
  ]);
  const failed = outcomes.find((outcome) => outcome.status === "rejected");
  if (failed) {
    throw failed.reason;
  }
}
