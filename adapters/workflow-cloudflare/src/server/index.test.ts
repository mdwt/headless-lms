import { describe, expect, it, vi } from "vitest";
import type { AutomationExecutor, EngineCallbackReply, Logger } from "@headless-lms/core/types";
import { ActionFailedError } from "@headless-lms/core/automations";
import { createCapturingLogger } from "@headless-lms/core/shared/logger";
import type { Callback } from "../protocol.js";
import { CloudflareWorkflowsEngine } from "./index.js";

const SECRET = "s".repeat(40);
const dispatch = {
  runId: "run_1",
  orgId: "org_1",
  automationId: "atm_1",
  actions: [{ type: "sendEmail", input: {} }],
  event: {
    id: "evt_1",
    type: "entitlement.created",
    orgId: "org_1",
    version: 1,
    occurredAt: "2026-12-25T10:00:00.000Z",
    data: {},
  },
};

function build(
  options: {
    executor?: Partial<AutomationExecutor>;
    respond?: () => Response | Promise<Response>;
    logger?: Logger;
    keepAliveMs?: number;
  } = {},
) {
  const fetcher = vi.fn(async (_url: unknown, _init?: RequestInit) =>
    options.respond ? options.respond() : Response.json({ ok: true }),
  );
  const engine = new CloudflareWorkflowsEngine(
    { workerUrl: "https://workflows.example.com", secret: SECRET },
    options.logger,
    {
      fetch: fetcher as unknown as typeof fetch,
      retryDelaysMs: [0, 0],
      ...(options.keepAliveMs && { keepAliveMs: options.keepAliveMs }),
    },
  );
  const runDelivery = vi.fn(async () => {});
  engine.register({ runAction: vi.fn(), finalize: vi.fn(async () => {}), ...options.executor });
  engine.registerDeliveries({ runDelivery });
  const sent = () => fetcher.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
  return { engine, fetcher, sent, runDelivery };
}

async function textOf(reply: EngineCallbackReply): Promise<string> {
  let text = "";
  for await (const chunk of reply.body) {
    text += chunk;
  }
  return text;
}

async function call(engine: CloudflareWorkflowsEngine, body: Callback) {
  const reply = await engine.handleCallback({
    headers: { authorization: `Bearer ${SECRET}` },
    rawBody: Buffer.from(JSON.stringify(body)),
  });
  expect(reply.status).toBe(200);
  return JSON.parse(await textOf(reply));
}

describe("calls to the Worker", () => {
  it("hands over a run under a new instance id each time, with the secret", async () => {
    const { engine, fetcher, sent } = build();
    await engine.dispatch(dispatch);
    await engine.dispatch(dispatch);

    const [first, second] = sent();
    expect(first).toMatchObject({ type: "run", dispatch });
    expect(first.instanceId).toMatch(/^run_1-[0-9a-f]{12}$/);
    expect(second.instanceId).not.toBe(first.instanceId);
    expect(fetcher.mock.calls[0]![1]?.headers).toMatchObject({ authorization: `Bearer ${SECRET}` });
  });

  it("retries an unreachable or failing Worker with the same instance id", async () => {
    const answers = [
      () => Promise.reject(new Error("connect ECONNREFUSED")),
      () => new Response("", { status: 503 }),
      () => Response.json({ ok: true }),
    ];
    const { engine, sent } = build({ respond: () => answers.shift()!() });
    await engine.dispatch(dispatch);

    const ids = sent().map(({ instanceId }) => instanceId);
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(1);
  });

  it("fails without the Worker's address or body in the message, and does not retry a refusal", async () => {
    const { engine, fetcher } = build({
      respond: () => new Response("secret detail", { status: 413 }),
    });
    await expect(engine.dispatch(dispatch)).rejects.toThrow(
      "The Cloudflare Workflows worker answered 413",
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("schedules, moves and cancels a job by its name and key", async () => {
    const { engine, sent } = build();
    const runAt = new Date("2026-12-25T10:05:00.000Z");
    await engine.at("discussion.post.publish", runAt, "pst_1", { postId: "pst_1" });
    await engine.cancel("discussion.post.publish", "pst_1");

    expect(sent()).toEqual([
      {
        type: "schedule",
        job: "discussion.post.publish",
        key: "pst_1",
        runAt: "2026-12-25T10:05:00.000Z",
        payload: { postId: "pst_1" },
      },
      { type: "cancel", job: "discussion.post.publish", key: "pst_1" },
    ]);
  });

  it("starts while the Worker is unreachable, logs it, and refuses a wrong secret", async () => {
    const { logger, entries } = createCapturingLogger();
    const down = build({ logger, respond: () => new Response("", { status: 502 }) });
    await expect(down.engine.start()).resolves.toBeUndefined();
    expect(entries.filter(({ level }) => level === "error").map(({ msg }) => msg)).toEqual([
      "cloudflare workflows worker not reached",
    ]);

    const refused = build({ respond: () => new Response("", { status: 401 }) });
    await expect(refused.engine.start()).rejects.toThrow("refused the secret");
  });
});

describe("callbacks from the Worker", () => {
  it("answers 401 without the secret and runs nothing", async () => {
    const runAction = vi.fn();
    const { engine } = build({ executor: { runAction } });
    for (const authorization of [undefined, "", `Bearer ${"x".repeat(40)}`, SECRET]) {
      const reply = await engine.handleCallback({
        headers: { authorization },
        rawBody: Buffer.from(
          JSON.stringify({ type: "action", dispatch, index: 0, lastAttempt: false }),
        ),
      });
      expect(reply.status).toBe(401);
    }
    expect(runAction).not.toHaveBeenCalled();
  });

  it("answers 400 to a body that is not JSON", async () => {
    const { engine } = build();
    const reply = await engine.handleCallback({
      headers: { authorization: `Bearer ${SECRET}` },
      rawBody: Buffer.from("{"),
    });
    expect(reply.status).toBe(400);
  });

  it("passes on an action failure's own message and hides any other", async () => {
    const { logger, entries } = createCapturingLogger();
    const errors = [new ActionFailedError("endpoint responded 500"), new Error("relation x")];
    const { engine } = build({
      logger,
      executor: {
        runAction: async () => {
          throw errors.shift();
        },
      },
    });
    const action = { type: "action", dispatch, index: 0, lastAttempt: true } as const;

    expect(await call(engine, action)).toEqual({ ok: false, error: "endpoint responded 500" });
    expect(entries).toHaveLength(0);
    expect(await call(engine, action)).toEqual({ ok: false, error: "The action failed" });
    expect(entries).toMatchObject([{ level: "error", msg: "automation action failed" }]);
  });

  it("gives a failed result without a reason the generic one when it finalizes", async () => {
    const finalize = vi.fn(async () => {});
    const { engine } = build({ executor: { finalize } });
    await call(engine, {
      type: "finalize",
      dispatch,
      results: [{ index: 0, type: "sendEmail", status: "failed" }],
    });
    expect(finalize).toHaveBeenCalledWith(dispatch, [
      { index: 0, type: "sendEmail", status: "failed", error: "The action failed" },
    ]);
  });

  it("runs a delivery with the attempt it is on", async () => {
    const { engine, runDelivery } = build();
    const delivery = { orgId: "org_1", deliveryId: "ndl_1" };
    await call(engine, { type: "delivery", delivery, lastAttempt: true });
    expect(runDelivery).toHaveBeenCalledWith(delivery, true);
  });

  it("runs a job by name, reports its failure and drops one without a handler", async () => {
    const { logger, entries } = createCapturingLogger();
    const { engine } = build({ logger });
    const run = vi.fn(async () => {
      throw new Error("db down");
    });
    engine.registerJobs([{ job: "known", run }], []);
    const job = { type: "job", key: "k", payload: { a: 1 }, fireId: "fire_1" } as const;

    expect(await call(engine, { ...job, job: "known" })).toEqual({
      ok: false,
      error: "job failed",
    });
    expect(run).toHaveBeenCalledWith({ a: 1 }, { id: "fire_1", startedAt: expect.any(Date) });
    expect(await call(engine, { ...job, job: "gone" })).toEqual({ ok: true, result: null });
    expect(entries.at(-1)).toMatchObject({ msg: "scheduled job has no handler" });
  });

  it("lists the jobs and automations due at a minute, each automation once", async () => {
    const { engine } = build({
      executor: {
        listSchedules: async () => [
          { orgId: "org_1", automationId: "atm_1", cron: "0 10 * * *" },
          { orgId: "org_1", automationId: "atm_1", cron: "0 * * * *" },
          { orgId: "org_2", automationId: "atm_2", cron: "5 10 * * *" },
        ],
      },
    });
    engine.registerJobs(
      [],
      [
        { job: "hourly", cron: "0 * * * *" },
        { job: "daily", cron: "0 14 * * *" },
      ],
    );
    expect(await call(engine, { type: "due", at: "2026-12-25T10:00:00.000Z" })).toEqual({
      ok: true,
      result: { jobs: ["hourly"], schedules: [{ orgId: "org_1", automationId: "atm_1" }] },
    });
  });

  it("fires every schedule of a call and reports a failure so the call is repeated", async () => {
    const fireSchedule = vi.fn(async (_orgId: string, automationId: string) => {
      if (automationId === "atm_1") {
        throw new Error("db down");
      }
    });
    const { engine } = build({ executor: { fireSchedule } });
    const at = "2026-12-25T10:00:00.000Z";
    const answer = await call(engine, {
      type: "fire",
      at,
      schedules: [
        { orgId: "org_1", automationId: "atm_1" },
        { orgId: "org_2", automationId: "atm_2" },
      ],
    });
    expect(answer).toEqual({ ok: false, error: "fire failed" });
    expect(fireSchedule).toHaveBeenLastCalledWith("org_2", "atm_2", new Date(at));
  });

  it("keeps the connection open with spaces while a call runs", async () => {
    const { engine } = build({
      keepAliveMs: 5,
      executor: {
        runAction: async () => {
          await new Promise((resolve) => setTimeout(resolve, 40));
          return { index: 0, type: "sendEmail", status: "completed" };
        },
      },
    });
    const reply = await engine.handleCallback({
      headers: { authorization: `Bearer ${SECRET}` },
      rawBody: Buffer.from(
        JSON.stringify({ type: "action", dispatch, index: 0, lastAttempt: false }),
      ),
    });
    const text = await textOf(reply);
    expect(text).toMatch(/^ {2,}\{/);
    expect(JSON.parse(text)).toMatchObject({ ok: true });
  });
});
