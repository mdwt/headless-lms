import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type {
  AutomationActionResult,
  AutomationDispatch,
  AutomationEngine,
  AutomationExecutor,
  DeliveryDispatch,
  DeliveryExecutor,
  EngineCallback,
  EngineCallbackReply,
  JsonValue,
  Logger,
} from "@headless-lms/core/types";
import type { RecurringJob, ScheduledJob, Scheduler } from "@headless-lms/core/shared/ports";
import {
  ACTION_FAILED,
  ActionFailedError,
  actionFailureMessage,
  cronMatches,
} from "@headless-lms/core/automations";
import { describeError, noopLogger } from "@headless-lms/core/shared/logger";
import type {
  Callback,
  CallbackAnswer,
  CallbackResults,
  Due,
  DueSchedule,
  WorkerRequest,
} from "../protocol.js";

export { CALLBACK_PATH } from "../protocol.js";

const WORKER_TIMEOUT_MS = 10_000;
const WORKER_RETRY_DELAYS_MS = [500, 2_000];
const KEEP_ALIVE_MS = 15_000;

export interface CloudflareWorkflowsConfig {
  workerUrl: string;
  secret: string;
}

export interface CloudflareWorkflowsOptions {
  fetch?: typeof fetch;
  retryDelaysMs?: number[];
  keepAliveMs?: number;
}

export class WorkflowWorkerError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "WorkflowWorkerError";
  }

  get retryable(): boolean {
    return this.status === undefined || this.status === 429 || this.status >= 500;
  }

  get refusesSecret(): boolean {
    return this.status === 401;
  }
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function* once(text: string): AsyncIterable<string> {
  yield text;
}

async function* keptAlive(answer: Promise<string>, everyMs: number): AsyncIterable<string> {
  yield " ";
  for (;;) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), everyMs);
    });
    const text = await Promise.race([answer, waited]);
    clearTimeout(timer);
    if (text !== null) {
      yield text;
      return;
    }
    yield " ";
  }
}

export class CloudflareWorkflowsEngine implements AutomationEngine, Scheduler {
  private executor: AutomationExecutor | undefined;
  private deliveries: DeliveryExecutor | undefined;
  private jobs = new Map<string, ScheduledJob>();
  private recurring: RecurringJob[] = [];
  private readonly logger: Logger;
  private readonly fetch: typeof fetch;
  private readonly retryDelaysMs: number[];
  private readonly keepAliveMs: number;
  private readonly authorization: string;

  constructor(
    private readonly config: CloudflareWorkflowsConfig,
    logger?: Logger,
    options: CloudflareWorkflowsOptions = {},
  ) {
    this.logger = logger ?? noopLogger;
    this.fetch = options.fetch ?? fetch;
    this.retryDelaysMs = options.retryDelaysMs ?? WORKER_RETRY_DELAYS_MS;
    this.keepAliveMs = options.keepAliveMs ?? KEEP_ALIVE_MS;
    this.authorization = `Bearer ${config.secret}`;
  }

  register(executor: AutomationExecutor): void {
    this.executor = executor;
  }

  registerDeliveries(executor: DeliveryExecutor): void {
    this.deliveries = executor;
  }

  registerJobs(handlers: ScheduledJob[], recurring: RecurringJob[]): void {
    this.jobs = new Map(handlers.map((handler) => [handler.job, handler]));
    this.recurring = [...recurring];
  }

  async dispatch(dispatch: AutomationDispatch): Promise<void> {
    const instanceId = `${dispatch.runId}-${randomBytes(6).toString("hex")}`;
    await this.send({ type: "run", instanceId, dispatch });
  }

  async deliver({ orgId, deliveryId }: DeliveryDispatch): Promise<void> {
    await this.send({ type: "deliver", delivery: { orgId, deliveryId } });
  }

  async at(job: string, runAt: Date, key: string, payload: JsonValue): Promise<void> {
    await this.send({ type: "schedule", job, key, runAt: runAt.toISOString(), payload });
  }

  async cancel(job: string, key: string): Promise<void> {
    await this.send({ type: "cancel", job, key });
  }

  async start(): Promise<void> {
    if (!this.executor || !this.deliveries) {
      throw new Error("CloudflareWorkflowsEngine.start called before register()");
    }
    try {
      await this.send({ type: "ping" });
      this.logger.info("cloudflare workflows worker answered", { url: this.config.workerUrl });
    } catch (err) {
      if (err instanceof WorkflowWorkerError && err.refusesSecret) {
        throw err;
      }
      this.logger.error("cloudflare workflows worker not reached", {
        url: this.config.workerUrl,
        err,
      });
    }
  }

  async stop(): Promise<void> {}

  async handleCallback(callback: EngineCallback): Promise<EngineCallbackReply> {
    if (!this.authorized(callback.headers.authorization)) {
      return { status: 401, body: once(JSON.stringify({ error: "unauthorized" })) };
    }
    let call: Callback;
    try {
      call = JSON.parse(callback.rawBody.toString("utf8")) as Callback;
    } catch {
      return { status: 400, body: once(JSON.stringify({ error: "invalid_body" })) };
    }
    const answer = this.answer(call).then((value) => JSON.stringify(value));
    return { status: 200, body: keptAlive(answer, this.keepAliveMs) };
  }

  private authorized(header: string | undefined): boolean {
    return header !== undefined && timingSafeEqual(digest(header), digest(this.authorization));
  }

  private async answer(call: Callback): Promise<CallbackAnswer<CallbackResults[Callback["type"]]>> {
    try {
      return { ok: true, result: await this.run(call) };
    } catch (err) {
      if (call.type === "action") {
        if (call.lastAttempt && !(err instanceof ActionFailedError)) {
          this.logger.error("automation action failed", {
            orgId: call.dispatch.orgId,
            automationId: call.dispatch.automationId,
            runId: call.dispatch.runId,
            index: call.index,
            err,
          });
        }
        return { ok: false, error: actionFailureMessage(err) };
      }
      this.logger.error("workflow callback failed", { type: call.type, ...subjectOf(call), err });
      return { ok: false, error: `${call.type} failed` };
    }
  }

  private async run(call: Callback): Promise<CallbackResults[Callback["type"]]> {
    switch (call.type) {
      case "action":
        return this.registered().runAction(call.dispatch, call.index);
      case "finalize":
        await this.registered().finalize(call.dispatch, call.results.map(withError));
        return null;
      case "delivery":
        if (!this.deliveries) {
          throw new Error("CloudflareWorkflowsEngine: delivery run before registerDeliveries()");
        }
        await this.deliveries.runDelivery(call.delivery, call.lastAttempt);
        return null;
      case "job":
        await this.runJob(call);
        return null;
      case "due":
        return this.due(new Date(call.at));
      case "fire":
        await this.fire(call.schedules, new Date(call.at));
        return null;
      default:
        throw new Error(`unknown workflow callback "${(call as { type: unknown }).type}"`);
    }
  }

  private registered(): AutomationExecutor {
    if (!this.executor) {
      throw new Error("CloudflareWorkflowsEngine: callback before register()");
    }
    return this.executor;
  }

  private async runJob(call: Extract<Callback, { type: "job" }>): Promise<void> {
    const handler = this.jobs.get(call.job);
    if (!handler) {
      this.logger.error("scheduled job has no handler", { job: call.job, key: call.key });
      return;
    }
    await handler.run(call.payload, { id: call.fireId, startedAt: new Date() });
  }

  private async due(at: Date): Promise<Due> {
    const schedules = (await this.registered().listSchedules?.()) ?? [];
    const automations = new Map<string, DueSchedule>();
    for (const { orgId, automationId, cron } of schedules) {
      if (cronMatches(cron, at)) {
        automations.set(automationId, { orgId, automationId });
      }
    }
    return {
      jobs: this.recurring.filter(({ cron }) => cronMatches(cron, at)).map(({ job }) => job),
      schedules: [...automations.values()],
    };
  }

  private async fire(schedules: DueSchedule[], at: Date): Promise<void> {
    const executor = this.registered();
    const failures: unknown[] = [];
    for (const { orgId, automationId } of schedules) {
      try {
        await executor.fireSchedule?.(orgId, automationId, at);
      } catch (err) {
        failures.push(err);
        this.logger.error("automation schedule not fired", {
          orgId,
          automationId,
          at: at.toISOString(),
          err,
        });
      }
    }
    if (failures.length > 0) {
      throw new Error(`${failures.length} of ${schedules.length} schedules not fired`);
    }
  }

  private async send(request: WorkerRequest): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await this.post(request);
        return;
      } catch (err) {
        const delay = this.retryDelaysMs[attempt];
        if (delay === undefined || !(err instanceof WorkflowWorkerError && err.retryable)) {
          throw err;
        }
        this.logger.warn("cloudflare workflows worker call retried", {
          type: request.type,
          error: describeError(err),
        });
        await sleep(delay);
      }
    }
  }

  private async post(request: WorkerRequest): Promise<void> {
    let response: Response;
    try {
      response = await this.fetch(this.config.workerUrl, {
        method: "POST",
        headers: { authorization: this.authorization, "content-type": "application/json" },
        body: JSON.stringify(request),
        redirect: "manual",
        signal: AbortSignal.timeout(WORKER_TIMEOUT_MS),
      });
      await response.arrayBuffer();
    } catch (err) {
      this.logger.debug("cloudflare workflows worker call failed", {
        type: request.type,
        error: describeError(err),
      });
      throw new WorkflowWorkerError("The Cloudflare Workflows worker could not be reached");
    }
    if (!response.ok) {
      throw new WorkflowWorkerError(
        response.status === 401
          ? "The Cloudflare Workflows worker refused the secret"
          : `The Cloudflare Workflows worker answered ${response.status}`,
        response.status,
      );
    }
  }
}

function withError(result: AutomationActionResult): AutomationActionResult {
  return result.status === "failed" && !result.error ? { ...result, error: ACTION_FAILED } : result;
}

function subjectOf(call: Callback): Record<string, string> {
  switch (call.type) {
    case "action":
    case "finalize":
      return { orgId: call.dispatch.orgId, runId: call.dispatch.runId };
    case "delivery":
      return { orgId: call.delivery.orgId, deliveryId: call.delivery.deliveryId };
    case "job":
      return { job: call.job, key: call.key };
    default:
      return {};
  }
}
