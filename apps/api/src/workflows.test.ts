import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { unstable_startWorker } from "wrangler";
import type {
  AutomationActionResult,
  AutomationDispatch,
  DeliveryDispatch,
  JsonValue,
} from "@headless-lms/core/types";
import { ActionFailedError } from "@headless-lms/core/automations";
import {
  CALLBACK_PATH,
  CloudflareWorkflowsEngine,
} from "@headless-lms/adapter-workflow-cloudflare/server";

const SECRET = "s".repeat(40);
const ORG = "org_1";

type Worker = Awaited<ReturnType<typeof unstable_startWorker>>;

const calls: string[] = [];
const finalized = new Map<string, AutomationActionResult[]>();
const deliveries: [string, boolean][] = [];
const jobs: { key: string; payload: JsonValue; fireId: string; at: number }[] = [];
const fired: string[] = [];
let runningJobs = 0;
let mostRunningJobs = 0;
let refuseNext = 0;

function dispatch(runId: string, types: string[]): AutomationDispatch {
  return {
    runId,
    orgId: ORG,
    automationId: "atm_1",
    actions: types.map((type) => ({ type, input: {} })),
    event: {
      id: "evt_1",
      type: "entitlement.created",
      orgId: ORG,
      version: 1,
      occurredAt: "2026-12-25T10:00:00.000Z",
      data: {},
    },
  };
}

function wire(engine: CloudflareWorkflowsEngine): void {
  engine.register({
    runAction: async (d, index) => {
      const type = d.actions[index]!.type;
      calls.push(`${d.runId}:${index}`);
      const attempts = calls.filter((call) => call === `${d.runId}:${index}`).length;
      if (type === "failsOnce" && attempts === 1) {
        throw new ActionFailedError("endpoint responded 500");
      }
      return { index, type, status: "completed" };
    },
    finalize: async (d, results) => {
      finalized.set(d.runId, results);
    },
    listSchedules: async () => [
      { orgId: ORG, automationId: "atm_due", cron: "30 9 * * *" },
      { orgId: ORG, automationId: "atm_other", cron: "31 12 * * *" },
    ],
    fireSchedule: async (_orgId, automationId, at) => {
      fired.push(`${automationId}@${at.toISOString()}`);
    },
  });
  engine.registerDeliveries({
    runDelivery: async (d: DeliveryDispatch, lastAttempt) => {
      deliveries.push([d.deliveryId, lastAttempt]);
    },
  });
  engine.registerJobs(
    [
      {
        job: "test.job",
        run: async (payload, fire) => {
          runningJobs += 1;
          mostRunningJobs = Math.max(mostRunningJobs, runningJobs);
          const key = (payload as { key: string }).key;
          jobs.push({ key, payload, fireId: fire.id, at: Date.now() });
          await new Promise((resolve) => setTimeout(resolve, 400));
          runningJobs -= 1;
        },
      },
      {
        job: "test.recurring",
        run: async (payload, fire) => {
          jobs.push({ key: "recurring", payload, fireId: fire.id, at: Date.now() });
        },
      },
    ],
    [{ job: "test.recurring", cron: "30 * * * *" }],
  );
}

describe("the Cloudflare Workflows engine on a local Worker", () => {
  let api: Server;
  let worker: Worker;
  let engine: CloudflareWorkflowsEngine;

  beforeAll(async () => {
    api = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        void (async () => {
          if (refuseNext > 0) {
            refuseNext -= 1;
            response.writeHead(503).end();
            return;
          }
          const reply = await engine.handleCallback({
            headers: { authorization: request.headers.authorization },
            rawBody: Buffer.concat(chunks),
          });
          response.writeHead(request.url === CALLBACK_PATH ? reply.status : 404);
          for await (const text of reply.body) {
            response.write(text);
          }
          response.end();
        })();
      });
    });
    await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
    const { port } = api.address() as AddressInfo;
    worker = await unstable_startWorker({
      config: fileURLToPath(new URL("../worker/wrangler.jsonc", import.meta.url)),
      envFiles: [],
      bindings: {
        API_URL: { type: "plain_text", value: `http://127.0.0.1:${port}` },
        WORKFLOWS_SECRET: { type: "secret_text", value: SECRET },
      },
      dev: {
        logLevel: "error",
        persist: false,
        watch: false,
        inspector: false,
        server: { hostname: "127.0.0.1", port: 0 },
      },
    });
    await worker.ready;
    const url = await worker.url;
    engine = new CloudflareWorkflowsEngine({ workerUrl: url.toString(), secret: SECRET });
    wire(engine);
  }, 60_000);

  afterAll(async () => {
    await worker?.dispose();
    await new Promise((resolve) => (api ? api.close(resolve) : resolve(undefined)));
  });

  it("starts with the shared secret and refuses to start with another", async () => {
    await expect(engine.start()).resolves.toBeUndefined();
    const other = new CloudflareWorkflowsEngine({
      workerUrl: (await worker.url).toString(),
      secret: "x".repeat(40),
    });
    wire(other);
    await expect(other.start()).rejects.toThrow("refused the secret");
  });

  it("runs the actions in order, retries a failed one and finalizes once", async () => {
    await engine.dispatch(dispatch("run_retry", ["first", "failsOnce", "last"]));
    await vi.waitFor(() => expect(finalized.has("run_retry")).toBe(true), 20_000);

    expect(calls.filter((call) => call.startsWith("run_retry"))).toEqual([
      "run_retry:0",
      "run_retry:1",
      "run_retry:1",
      "run_retry:2",
    ]);
    expect(finalized.get("run_retry")).toEqual([
      { index: 0, type: "first", status: "completed" },
      { index: 1, type: "failsOnce", status: "completed" },
      { index: 2, type: "last", status: "completed" },
    ]);
  }, 30_000);

  it("keeps a run while the API is down and carries on when it is back", async () => {
    refuseNext = 1;
    await engine.dispatch(dispatch("run_outage", ["only"]));
    await vi.waitFor(() => expect(finalized.has("run_outage")).toBe(true), 20_000);

    expect(calls.filter((call) => call.startsWith("run_outage"))).toEqual(["run_outage:0"]);
  }, 30_000);

  it("runs a delivery once however often it is handed over", async () => {
    await engine.deliver({ orgId: ORG, deliveryId: "ndl_1" });
    await engine.deliver({ orgId: ORG, deliveryId: "ndl_1" });
    await vi.waitFor(() => expect(deliveries).toEqual([["ndl_1", false]]), 10_000);
    await new Promise((resolve) => setTimeout(resolve, 1_000));

    expect(deliveries).toHaveLength(1);
  }, 20_000);

  it("runs a job at its time, moves it, cancels it and never overlaps one key", async () => {
    const soon = Date.now() + 1_500;
    await engine.at("test.job", new Date(Date.now() + 60_000), "moved", { key: "moved", v: 1 });
    await engine.at("test.job", new Date(soon), "moved", { key: "moved", v: 2 });
    await engine.at("test.job", new Date(soon), "cancelled", { key: "cancelled" });
    await engine.cancel("test.job", "cancelled");
    await vi.waitFor(() => expect(jobs.map(({ key }) => key)).toContain("moved"), 10_000);
    await engine.at("test.job", new Date(), "moved", { key: "moved", v: 3 });
    await vi.waitFor(() => expect(jobs).toHaveLength(2), 10_000);

    expect(jobs.map(({ payload }) => payload)).toEqual([
      { key: "moved", v: 2 },
      { key: "moved", v: 3 },
    ]);
    expect(jobs[0]!.at).toBeGreaterThanOrEqual(soon);
    expect(jobs[0]!.fireId).not.toBe(jobs[1]!.fireId);
    expect(mostRunningJobs).toBe(1);
  }, 30_000);

  it("fires what is due at each minute once, looking back over missed minutes", async () => {
    jobs.length = 0;
    const at = Date.parse("2026-12-20T09:33:00.000Z");
    for (const time of [at, at + 60_000]) {
      const trigger = `/cdn-cgi/handler/scheduled?cron=*+*+*+*+*&time=${time}`;
      const response = await fetch(new URL(trigger, await worker.url));
      expect(await response.text()).toBe("ok");
    }
    await vi.waitFor(() => {
      expect(fired).toHaveLength(1);
      expect(jobs).toHaveLength(1);
    }, 15_000);
    await new Promise((resolve) => setTimeout(resolve, 1_000));

    expect(fired).toEqual(["atm_due@2026-12-20T09:30:00.000Z"]);
    expect(jobs.map(({ key }) => key)).toEqual(["recurring"]);
  }, 30_000);
});
