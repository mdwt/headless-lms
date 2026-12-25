import type {
  AutomationActionResult,
  AutomationDispatch,
  DeliveryDispatch,
  JsonValue,
} from "@headless-lms/core/types";

export type WorkerRequest =
  | { type: "ping" }
  | { type: "run"; instanceId: string; dispatch: AutomationDispatch }
  | { type: "deliver"; delivery: DeliveryDispatch }
  | { type: "schedule"; job: string; key: string; runAt: string; payload: JsonValue }
  | { type: "cancel"; job: string; key: string };

export interface DueSchedule {
  orgId: string;
  automationId: string;
}

export interface Due {
  jobs: string[];
  schedules: DueSchedule[];
}

export type Callback =
  | { type: "action"; dispatch: AutomationDispatch; index: number; lastAttempt: boolean }
  | { type: "finalize"; dispatch: AutomationDispatch; results: AutomationActionResult[] }
  | { type: "delivery"; delivery: DeliveryDispatch; lastAttempt: boolean }
  | { type: "job"; job: string; key: string; payload: JsonValue; fireId: string }
  | { type: "due"; at: string }
  | { type: "fire"; at: string; schedules: DueSchedule[] };

export interface CallbackResults {
  action: AutomationActionResult;
  finalize: null;
  delivery: null;
  job: null;
  due: Due;
  fire: null;
}

export type CallbackAnswer<T> = { ok: true; result: T } | { ok: false; error: string };

export const CALLBACK_PATH = "/api/automation-engine/callbacks";
