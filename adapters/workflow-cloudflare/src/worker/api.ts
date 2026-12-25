import type { Callback, CallbackAnswer, CallbackResults } from "../protocol.js";
import { CALLBACK_PATH } from "../protocol.js";

const CALL_TIMEOUT_MS = 15 * 60_000;
const NO_ANSWER_IN_TIME = new Set([504, 524]);

export interface ApiEnv {
  API_URL: string;
  WORKFLOWS_SECRET: string;
  API?: { fetch: typeof fetch };
}

export class ApiUnavailableError extends Error {
  constructor(reason: string) {
    super(`The API did not take the call: ${reason}`);
    this.name = "ApiUnavailableError";
  }
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function lost(reason: unknown): { ok: false; error: string } {
  console.error("the API's answer was lost", reason);
  return { ok: false, error: "The API's answer was lost" };
}

export async function callApi<C extends Callback>(
  env: ApiEnv,
  call: C,
): Promise<CallbackAnswer<CallbackResults[C["type"]]>> {
  const signal = AbortSignal.timeout(CALL_TIMEOUT_MS);
  let response: Response;
  try {
    const request = new Request(new URL(CALLBACK_PATH, env.API_URL).toString(), {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.WORKFLOWS_SECRET}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(call),
      redirect: "manual",
      signal,
    });
    response = env.API ? await env.API.fetch(request) : await fetch(request);
  } catch (err) {
    if (signal.aborted) {
      return lost(err);
    }
    throw new ApiUnavailableError(messageOf(err));
  }
  if (response.status !== 200) {
    await response.body?.cancel();
    if (NO_ANSWER_IN_TIME.has(response.status)) {
      return lost(`status ${response.status}`);
    }
    throw new ApiUnavailableError(`status ${response.status}`);
  }
  try {
    return JSON.parse(await response.text()) as CallbackAnswer<CallbackResults[C["type"]]>;
  } catch (err) {
    return lost(err);
  }
}
