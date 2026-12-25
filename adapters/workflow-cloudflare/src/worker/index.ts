import {
  DurableObject,
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";
import type { AutomationDispatch, DeliveryDispatch, JsonValue } from "@headless-lms/core/types";
import type { WorkerRequest } from "../protocol.js";
import { type ApiEnv, callApi } from "./api.js";
import { type PendingJob, Timer } from "./job-timer.js";
import { type CallApi, callWithRetries, runAutomation, runDelivery, runTick } from "./steps.js";

const MINUTE_MS = 60_000;
const TICKS_LOOKED_BACK = 10;
const TICK_RETENTION = "1 day";
const RESTARTABLE = new Set(["errored", "terminated"]);

export interface ScheduledJobParams {
  job: string;
  key: string;
  payload: JsonValue;
}

export interface ScheduleTickParams {
  at: string;
}

export interface WorkflowsEnv extends ApiEnv {
  AUTOMATION_RUN: Workflow<AutomationDispatch>;
  NOTIFICATION_DELIVERY: Workflow<DeliveryDispatch>;
  SCHEDULED_JOB: Workflow<ScheduledJobParams>;
  SCHEDULE_TICK: Workflow<ScheduleTickParams>;
  JOB_TIMER: DurableObjectNamespace<JobTimer>;
}

function timerFor(env: WorkflowsEnv, job: string, key: string): DurableObjectStub<JobTimer> {
  return env.JOB_TIMER.get(env.JOB_TIMER.idFromName(JSON.stringify([job, key])));
}

function apiOf(env: WorkflowsEnv): CallApi {
  return (call) => callApi(env, call);
}

function alreadyExists(err: unknown): boolean {
  return err instanceof Error && /already[_ ]exists/i.test(err.message);
}

async function createOnce<P>(workflow: Workflow<P>, id: string, params: P): Promise<boolean> {
  try {
    await workflow.create({ id, params });
    return true;
  } catch (err) {
    if (alreadyExists(err)) {
      return false;
    }
    throw err;
  }
}

export class AutomationRun extends WorkflowEntrypoint<WorkflowsEnv, AutomationDispatch> {
  override async run(event: WorkflowEvent<AutomationDispatch>, step: WorkflowStep): Promise<void> {
    await runAutomation(step, apiOf(this.env), event.payload);
  }
}

export class NotificationDelivery extends WorkflowEntrypoint<WorkflowsEnv, DeliveryDispatch> {
  override async run(event: WorkflowEvent<DeliveryDispatch>, step: WorkflowStep): Promise<void> {
    await runDelivery(step, apiOf(this.env), event.payload);
  }
}

export class ScheduledJob extends WorkflowEntrypoint<WorkflowsEnv, ScheduledJobParams> {
  override async run(event: WorkflowEvent<ScheduledJobParams>, step: WorkflowStep): Promise<void> {
    const { job, key, payload } = event.payload;
    const fireId = event.instanceId;
    try {
      const answer = await callWithRetries(step, apiOf(this.env), "run", () => ({
        type: "job",
        job,
        key,
        payload,
        fireId,
      }));
      if (!answer.ok) {
        throw new Error(answer.error);
      }
    } finally {
      await step.do("release", async () => {
        await timerFor(this.env, job, key).finished(fireId);
      });
    }
  }
}

export class ScheduleTick extends WorkflowEntrypoint<WorkflowsEnv, ScheduleTickParams> {
  override async run(event: WorkflowEvent<ScheduleTickParams>, step: WorkflowStep): Promise<void> {
    const { at } = event.payload;
    await runTick(step, apiOf(this.env), at, async (job) => {
      await timerFor(this.env, job, job).schedule(job, job, Date.parse(at), null);
    });
  }
}

export class JobTimer extends DurableObject<WorkflowsEnv> {
  private readonly timer = new Timer(this.ctx.storage, {
    start: async ({ job, key, payload, instanceId }: PendingJob) => {
      await createOnce(this.env.SCHEDULED_JOB, instanceId, { job, key, payload });
    },
    status: async (instanceId) => {
      try {
        return (await (await this.env.SCHEDULED_JOB.get(instanceId)).status()).status;
      } catch (err) {
        if (err instanceof Error && /not[_ ]found/i.test(err.message)) {
          return "unknown";
        }
        throw err;
      }
    },
  });

  async schedule(job: string, key: string, runAt: number, payload: JsonValue): Promise<void> {
    await this.timer.schedule(job, key, runAt, payload);
  }

  async cancel(): Promise<void> {
    await this.timer.cancel();
  }

  async finished(instanceId: string): Promise<void> {
    await this.timer.finished(instanceId);
  }

  override async alarm(): Promise<void> {
    await this.timer.alarm();
  }
}

async function deliver(env: WorkflowsEnv, delivery: DeliveryDispatch): Promise<void> {
  const created = await createOnce(env.NOTIFICATION_DELIVERY, delivery.deliveryId, delivery);
  if (created) {
    return;
  }
  const instance = await env.NOTIFICATION_DELIVERY.get(delivery.deliveryId);
  if (RESTARTABLE.has((await instance.status()).status)) {
    await instance.restart();
  }
}

async function handle(env: WorkflowsEnv, request: WorkerRequest): Promise<Response> {
  switch (request.type) {
    case "ping":
      break;
    case "run":
      await createOnce(env.AUTOMATION_RUN, request.instanceId, request.dispatch);
      break;
    case "deliver":
      await deliver(env, request.delivery);
      break;
    case "schedule":
      await timerFor(env, request.job, request.key).schedule(
        request.job,
        request.key,
        Date.parse(request.runAt),
        request.payload,
      );
      break;
    case "cancel":
      await timerFor(env, request.job, request.key).cancel();
      break;
    default:
      return Response.json({ error: "invalid_body" }, { status: 400 });
  }
  return Response.json({ ok: true });
}

async function authorized(request: Request, secret: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [given, expected] = await Promise.all(
    [request.headers.get("authorization") ?? "", `Bearer ${secret}`].map((value) =>
      crypto.subtle.digest("SHA-256", encoder.encode(value)),
    ),
  );
  return crypto.subtle.timingSafeEqual(given!, expected!);
}

export async function handleRequest(request: Request, env: WorkflowsEnv): Promise<Response> {
  if (!env.WORKFLOWS_SECRET) {
    return Response.json({ error: "WORKFLOWS_SECRET is not set" }, { status: 503 });
  }
  if (!(await authorized(request, env.WORKFLOWS_SECRET))) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  let body: WorkerRequest;
  try {
    body = await request.json<WorkerRequest>();
  } catch {
    return Response.json({ error: "invalid_body" }, { status: 400 });
  }
  try {
    return await handle(env, body);
  } catch (err) {
    console.error("workflow request failed", body.type, err);
    return Response.json({ error: "failed" }, { status: 500 });
  }
}

export async function handleScheduled(
  controller: Pick<ScheduledController, "scheduledTime">,
  env: WorkflowsEnv,
): Promise<void> {
  const latest = Math.floor(controller.scheduledTime / MINUTE_MS) * MINUTE_MS;
  const instances = Array.from({ length: TICKS_LOOKED_BACK }, (_, back) => {
    const at = new Date(latest - back * MINUTE_MS).toISOString();
    return {
      id: `tick-${at.slice(0, 16).replace(":", "-")}`,
      params: { at },
      retention: { successRetention: TICK_RETENTION, errorRetention: TICK_RETENTION } as const,
    };
  });
  const { errors } = await env.SCHEDULE_TICK.createBatch({ instances });
  const refused = errors.filter(({ code }) => code !== 10405);
  if (refused.length > 0) {
    throw new Error(`schedule ticks not created: ${JSON.stringify(refused)}`);
  }
}

export default {
  fetch: handleRequest,
  scheduled: handleScheduled,
} satisfies ExportedHandler<WorkflowsEnv>;
