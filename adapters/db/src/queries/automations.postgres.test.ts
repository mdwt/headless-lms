import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { createFileUrls } from "@headless-lms/core/assets";
import type { RunsScope } from "@headless-lms/core/automations";
import { orgRoleSet } from "@headless-lms/core/organizations";
import {
  automationDetailSchema,
  automationListItemSchema,
  automationRunDetailSchema,
  automationRunListItemSchema,
  webhookDetailSchema,
  webhookListItemSchema,
} from "@headless-lms/core/schemas";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import { genId } from "@headless-lms/core/shared/id";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type {
  AutomationRunsQuery,
  AutomationSort,
  AutomationsQuery,
  WebhooksQuery,
} from "@headless-lms/core/types";
import { runMigrations } from "../migrate.js";
import { DrizzleAutomationsQueries } from "./automations.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("automations queries on Postgres", () => {
  let pool: pg.Pool;
  let queries: DrizzleAutomationsQueries;
  const org = genId("organization");
  const elsewhere = genId("organization");
  const scope: QueryScope = { orgId: org, viewerId: "ou_sarah" };
  const outside: QueryScope = { orgId: elsewhere, viewerId: "ou_zoe" };
  const readable = ["message.sent", "entitlement.created"];
  const runScope: RunsScope = { ...scope, triggers: readable };
  const outsideRuns: RunsScope = { ...outside, triggers: readable };
  const welcome = genId("automation");
  const reminder = genId("automation");
  const hook = genId("automation");
  const pausedHook = genId("automation");
  const foreign = genId("automation");
  const foreignHook = genId("automation");
  const secretRef = genId("credential");
  const base = Date.parse("2026-11-01T09:00:00.000Z");
  const runs: string[] = [];
  const grantEvent = genId("event");

  const page = <Q extends object>(query: Q = {} as Q) => ({ page: 1, pageSize: 20, ...query });

  async function automation(
    orgId: string,
    id: string,
    kind: "workflow" | "webhook",
    fields: {
      name: string;
      description?: string | null;
      triggers: string[];
      actions: unknown[];
      enabled?: boolean;
      filter?: Record<string, unknown> | null;
      createdAt: string;
    },
  ): Promise<void> {
    await pool.query(
      `insert into automations (org_id, id, name, kind, description, triggers, actions, enabled, filter, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
      [
        orgId,
        id,
        fields.name,
        kind,
        fields.description ?? null,
        fields.triggers,
        JSON.stringify(fields.actions),
        fields.enabled ?? true,
        fields.filter ? JSON.stringify(fields.filter) : null,
        fields.createdAt,
      ],
    );
  }

  async function run(
    orgId: string,
    automationId: string,
    fields: {
      status: "running" | "completed" | "failed";
      startedAt: number;
      finishedAt?: number | null;
      event?: Record<string, unknown>;
      results?: unknown[];
    },
  ): Promise<string> {
    const id = genId("automationRun");
    const event = {
      type: "message.sent",
      version: 1,
      id: genId("event"),
      orgId,
      occurredAt: new Date(fields.startedAt).toISOString(),
      data: { chatId: "cht_1" },
      ...fields.event,
    };
    await pool.query(
      `insert into automation_runs (org_id, id, automation_id, trigger, event_id, event, status, action_results, started_at, finished_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        orgId,
        id,
        automationId,
        event.type,
        event.id,
        JSON.stringify(event),
        fields.status,
        JSON.stringify(fields.results ?? []),
        new Date(fields.startedAt),
        fields.finishedAt == null ? null : new Date(fields.finishedAt),
      ],
    );
    return id;
  }

  function listRuns(query: Partial<AutomationRunsQuery> = {}, automationId = welcome) {
    return queries.listAutomationRuns(automationId, { page: 1, pageSize: 20, ...query }, runScope);
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    queries = new DrizzleAutomationsQueries(drizzle(pool), {
      roles: orgRoleSet(),
      fileUrls: createFileUrls((key) => `https://cdn.test/${key}`),
    });
    const owner = genId("user");
    await pool.query("insert into users (id, email) values ($1, $2)", [owner, `${owner}@test`]);
    for (const [id, name] of [
      [org, "Spanish in 90 Days"],
      [elsewhere, "Glass School"],
    ] as const) {
      await pool.query(
        "insert into organizations (id, name, slug, created_by) values ($1, $2, $1, $3)",
        [id, name, owner],
      );
    }

    await automation(org, welcome, "workflow", {
      name: "Welcome email",
      description: "Greets a new student",
      triggers: ["entitlement.created", "schedule:0 9 * * *"],
      actions: [{ type: "sendEmail", input: { template: "accessGranted" } }],
      filter: { status: "active" },
      createdAt: "2026-10-01T09:00:00Z",
    });
    await automation(org, reminder, "workflow", {
      name: "Course reminder",
      triggers: ["progress.completed"],
      actions: [{ type: "slack.postToChannel", input: { channel: "#wins" } }],
      enabled: false,
      createdAt: "2026-10-03T09:00:00Z",
    });
    await automation(org, hook, "webhook", {
      name: "https://hooks.example.com/lms",
      description: "CRM sync",
      triggers: ["entitlement.created", "entitlement.revoked"],
      actions: [
        { type: "deliverWebhook", input: { url: "https://hooks.example.com/lms", secretRef } },
      ],
      createdAt: "2026-10-02T09:00:00Z",
    });
    await automation(org, pausedHook, "webhook", {
      name: "https://old.example.com/in",
      triggers: ["user.created"],
      actions: [
        { type: "deliverWebhook", input: { url: "https://old.example.com/in", secretRef } },
      ],
      enabled: false,
      createdAt: "2026-10-04T09:00:00Z",
    });
    await automation(elsewhere, foreign, "workflow", {
      name: "Kiln alert",
      triggers: ["entitlement.created"],
      actions: [{ type: "sendEmail", input: { template: "accessGranted" } }],
      createdAt: "2026-10-05T09:00:00Z",
    });
    await automation(elsewhere, foreignHook, "webhook", {
      name: "https://glass.example.com/in",
      triggers: ["entitlement.created"],
      actions: [
        { type: "deliverWebhook", input: { url: "https://glass.example.com/in", secretRef } },
      ],
      createdAt: "2026-10-06T09:00:00Z",
    });

    for (let i = 0; i < 5; i++) {
      runs.push(
        await run(org, welcome, {
          status: i === 4 ? "running" : i % 2 === 0 ? "completed" : "failed",
          startedAt: base + i * 60_000,
          finishedAt: i === 4 ? null : base + (10 - i) * 60_000,
          results:
            i === 4
              ? []
              : [
                  i % 2 === 0
                    ? { index: 0, type: "sendEmail", status: "completed", recipients: ["ou_james"] }
                    : { index: 0, type: "sendEmail", status: "failed", error: "The action failed" },
                ],
        }),
      );
    }
    runs.push(
      await run(org, hook, {
        status: "completed",
        startedAt: base,
        finishedAt: base + 1_000,
        event: {
          type: "entitlement.created",
          id: grantEvent,
          data: {
            id: "ent_1",
            orgId: org,
            orgUserId: "ou_james",
            contentId: "crs_1",
            bundleId: null,
            status: "active",
            source: "manual",
            grantedAt: "2026-11-01T09:00:00.000Z",
            expiresAt: null,
            revokedAt: null,
            createdAt: "2026-11-01T09:00:00.000Z",
            updatedAt: "2026-11-01T09:00:00.000Z",
            internalNote: "never shown",
          },
          metadata: { requestId: "req_1" },
        },
        results: [{ index: 0, type: "deliverWebhook", status: "completed" }],
      }),
    );
    await run(elsewhere, welcome, { status: "completed", startedAt: base, finishedAt: base });
  });

  afterAll(async () => {
    await pool?.end();
  });

  describe("listAutomations", () => {
    it("lists the workflows of the organization, newest first, and no webhook", async () => {
      const { rows, total } = await queries.listAutomations(page(), scope);

      expect(rows.map((row) => row.id)).toEqual([reminder, welcome]);
      expect(total).toBe(2);
      expect(rows[1]).toEqual({
        orgId: org,
        id: welcome,
        name: "Welcome email",
        description: "Greets a new student",
        triggers: ["entitlement.created", "schedule:0 9 * * *"],
        actions: [{ type: "sendEmail", input: { template: "accessGranted" } }],
        enabled: true,
        filter: { status: "active" },
        createdAt: new Date("2026-10-01T09:00:00Z"),
        updatedAt: new Date("2026-10-01T09:00:00Z"),
      });
      expect(rows[0]).toMatchObject({ description: null, enabled: false, filter: null });
      for (const row of rows) {
        expect(automationListItemSchema.parse(row)).toEqual(row);
      }
    });

    it("keeps to the organization of the scope", async () => {
      const { rows } = await queries.listAutomations(page(), outside);

      expect(rows.map((row) => row.id)).toEqual([foreign]);
    });

    it("searches the name, description, triggers and action types, ignoring case", async () => {
      const found = async (search: string) =>
        (await queries.listAutomations(page({ search }), scope)).rows.map((row) => row.id);

      expect(await found("WELCOME")).toEqual([welcome]);
      expect(await found("greets a new")).toEqual([welcome]);
      expect(await found("progress.completed")).toEqual([reminder]);
      expect(await found("slack.post")).toEqual([reminder]);
      expect(await found("nothing like this")).toEqual([]);
    });

    it("filters by enabled and by trigger", async () => {
      const ids = async (query: Partial<AutomationsQuery>) =>
        (await queries.listAutomations(page(query), scope)).rows.map((row) => row.id);

      expect(await ids({ enabled: true })).toEqual([welcome]);
      expect(await ids({ enabled: false })).toEqual([reminder]);
      expect(await ids({ trigger: ["progress.completed", "user.created"] })).toEqual([reminder]);
      expect(await ids({ trigger: ["entitlement.created"], enabled: false })).toEqual([]);
    });

    it("sorts by name, first trigger, steps and dates, and pages in SQL", async () => {
      const ids = async (sort: AutomationSort) =>
        (await queries.listAutomations(page({ sort }), scope)).rows.map((row) => row.id);

      expect(await ids("name")).toEqual([reminder, welcome]);
      expect(await ids("-name")).toEqual([welcome, reminder]);
      expect(await ids("trigger")).toEqual([welcome, reminder]);
      expect(await ids("createdAt")).toEqual([welcome, reminder]);
      const second = await queries.listAutomations(
        page({ sort: "name", pageSize: 1, page: 2 }),
        scope,
      );
      expect(second).toMatchObject({ total: 2, page: 2, pageSize: 1 });
      expect(second.rows.map((row) => row.id)).toEqual([welcome]);
      expect(await queries.listAutomations(page({ page: 3, pageSize: 1 }), scope)).toEqual({
        rows: [],
        total: 2,
        page: 3,
        pageSize: 1,
      });
    });
  });

  describe("getAutomation", () => {
    it("reads one workflow in the shape of a list row", async () => {
      const [, listed] = (await queries.listAutomations(page(), scope)).rows;
      const automation = await queries.getAutomation(welcome, scope);

      expect(automation).toEqual(listed);
      expect(automationDetailSchema.parse(automation)).toEqual(automation);
    });

    it("answers not found for a webhook, an unknown id and another organization's workflow", async () => {
      await expect(queries.getAutomation(hook, scope)).rejects.toThrow(NotFoundError);
      await expect(queries.getAutomation("atm_missing", scope)).rejects.toThrow(NotFoundError);
      await expect(queries.getAutomation(foreign, scope)).rejects.toThrow(NotFoundError);
    });
  });

  describe("listWebhooks", () => {
    it("lists the webhooks of the organization, newest first, without their secret reference", async () => {
      const { rows } = await queries.listWebhooks(page(), scope);

      expect(rows).toEqual([
        {
          orgId: org,
          id: pausedHook,
          url: "https://old.example.com/in",
          events: ["user.created"],
          description: null,
          enabled: false,
          createdAt: new Date("2026-10-04T09:00:00Z"),
          updatedAt: new Date("2026-10-04T09:00:00Z"),
        },
        {
          orgId: org,
          id: hook,
          url: "https://hooks.example.com/lms",
          events: ["entitlement.created", "entitlement.revoked"],
          description: "CRM sync",
          enabled: true,
          createdAt: new Date("2026-10-02T09:00:00Z"),
          updatedAt: new Date("2026-10-02T09:00:00Z"),
        },
      ]);
      expect(JSON.stringify(rows)).not.toContain(secretRef);
      for (const row of rows) {
        expect(webhookListItemSchema.parse(row)).toEqual(row);
      }
    });

    it("keeps to the organization of the scope", async () => {
      const { rows } = await queries.listWebhooks(page(), outside);

      expect(rows.map((row) => row.id)).toEqual([foreignHook]);
    });

    it("searches the URL, description and events, filters by enabled and event, and sorts", async () => {
      const ids = async (query: Partial<WebhooksQuery>) =>
        (await queries.listWebhooks(page(query), scope)).rows.map((row) => row.id);

      expect(await ids({ search: "HOOKS.example" })).toEqual([hook]);
      expect(await ids({ search: "crm sync" })).toEqual([hook]);
      expect(await ids({ search: "user.created" })).toEqual([pausedHook]);
      expect(await ids({ enabled: true })).toEqual([hook]);
      expect(await ids({ event: ["entitlement.revoked"] })).toEqual([hook]);
      expect(await ids({ sort: "url" })).toEqual([hook, pausedHook]);
      expect(await ids({ sort: "-events" })).toEqual([hook, pausedHook]);
      expect(await ids({ sort: "createdAt" })).toEqual([hook, pausedHook]);
      expect(await queries.listWebhooks(page({ pageSize: 1, page: 2 }), scope)).toMatchObject({
        total: 2,
        rows: [{ id: hook }],
      });
    });
  });

  describe("getWebhook", () => {
    it("reads one webhook in the shape of a list row", async () => {
      const [, listed] = (await queries.listWebhooks(page(), scope)).rows;
      const webhook = await queries.getWebhook(hook, scope);

      expect(webhook).toEqual(listed);
      expect(webhookDetailSchema.parse(webhook)).toEqual(webhook);
    });

    it("answers not found for a workflow, an unknown id and another organization's webhook", async () => {
      await expect(queries.getWebhook(welcome, scope)).rejects.toThrow(NotFoundError);
      await expect(queries.getWebhook("atm_missing", scope)).rejects.toThrow(NotFoundError);
      await expect(queries.getWebhook(foreignHook, scope)).rejects.toThrow(NotFoundError);
    });
  });

  describe("listAutomationRuns", () => {
    it("pages the runs of one automation, latest start first", async () => {
      const first = await listRuns({ pageSize: 2 });
      const last = await listRuns({ page: 3, pageSize: 2 });

      expect(first).toMatchObject({ total: 5, page: 1, pageSize: 2 });
      expect(first.rows.map((row) => row.id)).toEqual([runs[4], runs[3]]);
      expect(last.rows.map((row) => row.id)).toEqual([runs[0]]);
      expect(first.rows[0]).toMatchObject({
        orgId: org,
        automationId: welcome,
        trigger: "message.sent",
        status: "running",
        actionResults: [],
        startedAt: new Date(base + 4 * 60_000),
        finishedAt: null,
      });
      for (const row of [...first.rows, ...last.rows]) {
        expect(automationRunListItemSchema.parse(row)).toEqual(row);
      }
    });

    it("keeps the total when the page is past the end", async () => {
      const page = await listRuns({ page: 9, pageSize: 2 });

      expect(page).toEqual({ rows: [], total: 5, page: 9, pageSize: 2 });
    });

    it("filters by status", async () => {
      const failed = await listRuns({ status: ["failed"] });

      expect(failed.total).toBe(2);
      expect(failed.rows.map((row) => row.id)).toEqual([runs[3], runs[1]]);
      expect(failed.rows[0]?.actionResults).toEqual([
        { index: 0, type: "sendEmail", status: "failed", error: "The action failed" },
      ]);
    });

    it("sorts by start, by finish with running runs last, and by status", async () => {
      const ids = async (sort: AutomationRunsQuery["sort"]) =>
        (await listRuns({ sort })).rows.map((row) => row.id);

      expect(await ids("startedAt")).toEqual(runs.slice(0, 5));
      expect(await ids("-startedAt")).toEqual(runs.slice(0, 5).reverse());
      expect(await ids("finishedAt")).toEqual([runs[3], runs[2], runs[1], runs[0], runs[4]]);
      expect(await ids("-finishedAt")).toEqual([runs[0], runs[1], runs[2], runs[3], runs[4]]);
      expect(await ids("status")).toEqual([runs[2], runs[0], runs[3], runs[1], runs[4]]);
      expect(await ids("-status")).toEqual([runs[4], runs[3], runs[1], runs[2], runs[0]]);
    });

    it("shows the event of a webhook delivery with only its public fields", async () => {
      const page = await listRuns({}, hook);

      expect(page.total).toBe(1);
      expect(page.rows[0]?.event).toEqual({
        type: "entitlement.created",
        version: 1,
        id: grantEvent,
        orgId: org,
        occurredAt: new Date(base).toISOString(),
        data: expect.objectContaining({ id: "ent_1", orgUserId: "ou_james", contentId: "crs_1" }),
      });
      expect(JSON.stringify(page.rows[0])).not.toContain("never shown");
    });

    it("is not found when the organization has neither the automation nor a run of it", async () => {
      await expect(listRuns({}, "atm_missing")).rejects.toThrow(NotFoundError);
      await expect(
        queries.listAutomationRuns(foreign, { page: 1, pageSize: 20 }, runScope),
      ).rejects.toThrow(NotFoundError);
    });

    it("lists the runs of a deleted automation and keeps to the organization", async () => {
      const deleted = genId("automation");
      await automation(org, deleted, "workflow", {
        name: "Retired welcome",
        triggers: ["message.sent"],
        actions: [{ type: "sendEmail", input: { template: "accessGranted" } }],
        createdAt: "2026-10-07T09:00:00Z",
      });
      const kept = await run(org, deleted, {
        status: "completed",
        startedAt: base,
        finishedAt: base,
      });
      await pool.query("delete from automations where org_id = $1 and id = $2", [org, deleted]);

      const page = await listRuns({}, deleted);
      const elsewhereRuns = await queries.listAutomationRuns(
        welcome,
        { page: 1, pageSize: 20 },
        outsideRuns,
      );

      expect(page.total).toBe(1);
      expect(page.rows[0]).toMatchObject({ id: kept, automationId: deleted, orgId: org });
      expect(elsewhereRuns.total).toBe(1);
      expect(elsewhereRuns.rows[0]).toMatchObject({ orgId: elsewhere, automationId: welcome });
      await expect(
        queries.listAutomationRuns(deleted, { page: 1, pageSize: 20 }, outsideRuns),
      ).rejects.toThrow(NotFoundError);
    });
  });

  describe("runs of an event the caller may not read", () => {
    it("are left out of the list and not found one by one", async () => {
      const messagesOnly: RunsScope = { ...scope, triggers: ["message.sent"] };
      const [delivery] = (await listRuns({}, hook)).rows;

      expect(
        await queries.listAutomationRuns(hook, { page: 1, pageSize: 20 }, messagesOnly),
      ).toEqual({ rows: [], total: 0, page: 1, pageSize: 20 });
      expect(
        (await queries.listAutomationRuns(welcome, { page: 1, pageSize: 20 }, messagesOnly)).total,
      ).toBe(5);
      await expect(queries.getAutomationRun(delivery!.id, messagesOnly)).rejects.toThrow(
        NotFoundError,
      );
      expect(await queries.getAutomationRun(delivery!.id, runScope)).toEqual(delivery);
      expect((await listRuns({ status: ["failed", "running"] })).total).toBe(3);
    });
  });

  describe("getAutomationRun", () => {
    it("reads one run in the shape of a list row", async () => {
      const page = await listRuns({ status: ["running"] });
      const found = await queries.getAutomationRun(runs[4]!, runScope);

      expect(found).toEqual(page.rows[0]);
      expect(automationRunDetailSchema.parse(found)).toEqual(found);
    });

    it("answers not found for an unknown run and a run of another organization", async () => {
      await expect(queries.getAutomationRun("run_missing", runScope)).rejects.toThrow(
        NotFoundError,
      );
      await expect(queries.getAutomationRun(runs[4]!, outsideRuns)).rejects.toThrow(NotFoundError);
    });
  });
});
