import { and, asc, desc, eq, gte, inArray, ne, sql, type SQL } from "drizzle-orm";
import type {
  AutomationRun,
  AutomationRunsQuery,
  NewAutomationRun,
  Page,
} from "@headless-lms/core/automations";
import type { DbExecutor } from "../../client.js";
import { automationRuns } from "../../schema/automations.js";
import { parseSort } from "@headless-lms/core/schemas";

const runSelection = {
  id: automationRuns.id,
  orgId: automationRuns.orgId,
  automationId: automationRuns.automationId,
  trigger: automationRuns.trigger,
  eventId: automationRuns.eventId,
  event: automationRuns.event,
  status: automationRuns.status,
  actionResults: automationRuns.actionResults,
  startedAt: automationRuns.startedAt,
  finishedAt: automationRuns.finishedAt,
  createdAt: automationRuns.createdAt,
  updatedAt: automationRuns.updatedAt,
};

interface RunRow {
  id: string;
  orgId: string;
  automationId: string;
  trigger: string;
  eventId: string;
  event: AutomationRun["event"];
  status: AutomationRun["status"];
  actionResults: AutomationRun["actionResults"];
  startedAt: Date;
  finishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

function toAutomationRun(row: RunRow): AutomationRun {
  return {
    id: row.id,
    orgId: row.orgId,
    automationId: row.automationId,
    trigger: row.trigger,
    eventId: row.eventId,
    event: row.event,
    status: row.status,
    actionResults: row.actionResults,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

const sortColumns = {
  startedAt: automationRuns.startedAt,
  finishedAt: automationRuns.finishedAt,
  status: automationRuns.status,
} as const;

export async function insertRun(
  db: DbExecutor,
  orgId: string,
  run: NewAutomationRun,
): Promise<AutomationRun | null> {
  const [inserted] = await db
    .insert(automationRuns)
    .values({
      orgId,
      automationId: run.automationId,
      trigger: run.trigger,
      eventId: run.event.id,
      event: run.event,
      status: run.status,
      actionResults: run.actionResults,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
    })
    .onConflictDoNothing({
      target: [automationRuns.orgId, automationRuns.automationId, automationRuns.eventId],
    })
    .returning(runSelection);
  return inserted ? toAutomationRun(inserted) : null;
}

export async function findRunById(
  db: DbExecutor,
  orgId: string,
  id: string,
): Promise<AutomationRun | null> {
  const [row] = await db
    .select(runSelection)
    .from(automationRuns)
    .where(and(eq(automationRuns.orgId, orgId), eq(automationRuns.id, id)))
    .limit(1);
  return row ? toAutomationRun(row) : null;
}

export async function restartRun(
  db: DbExecutor,
  orgId: string,
  id: string,
  startedAt: Date,
): Promise<AutomationRun | null> {
  const [restarted] = await db
    .update(automationRuns)
    .set({ status: "running", actionResults: [], startedAt, finishedAt: null })
    .where(
      and(
        eq(automationRuns.orgId, orgId),
        eq(automationRuns.id, id),
        ne(automationRuns.status, "running"),
      ),
    )
    .returning(runSelection);
  return restarted ? toAutomationRun(restarted) : null;
}

export async function recordRunOutcome(
  db: DbExecutor,
  orgId: string,
  id: string,
  outcome: {
    status: AutomationRun["status"];
    actionResults: AutomationRun["actionResults"];
    finishedAt: Date;
  },
): Promise<AutomationRun | null> {
  const [updated] = await db
    .update(automationRuns)
    .set({
      status: outcome.status,
      actionResults: outcome.actionResults,
      finishedAt: outcome.finishedAt,
    })
    .where(and(eq(automationRuns.orgId, orgId), eq(automationRuns.id, id)))
    .returning(runSelection);
  return updated ? toAutomationRun(updated) : null;
}

export async function listRuns(
  db: DbExecutor,
  orgId: string,
  automationId: string,
  query: AutomationRunsQuery,
): Promise<Page<AutomationRun>> {
  const conditions: SQL[] = [
    eq(automationRuns.orgId, orgId),
    eq(automationRuns.automationId, automationId),
  ];
  if (query.status) {
    conditions.push(inArray(automationRuns.status, query.status));
  }
  const where = and(...conditions);

  const { field, direction } = parseSort(query.sort ?? "-startedAt");
  const order = direction === "desc" ? desc : asc;
  const column = sortColumns[field];
  const orderBy = [
    sql`${column} ${direction === "desc" ? sql`desc` : sql`asc`} nulls last`,
    order(automationRuns.id),
  ];

  const offset = (query.page - 1) * query.pageSize;

  const rows = await db
    .select(runSelection)
    .from(automationRuns)
    .where(where)
    .orderBy(...orderBy)
    .limit(query.pageSize)
    .offset(offset);

  const [{ total } = { total: 0 }] = await db
    .select({ total: sql<number>`cast(count(*) as int)` })
    .from(automationRuns)
    .where(where);

  return {
    rows: rows.map(toAutomationRun),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function recentRecipients(
  db: DbExecutor,
  orgId: string,
  automationId: string,
  chatId: string,
  since: Date,
): Promise<string[]> {
  const rows = await db
    .select({
      actionResults: automationRuns.actionResults,
    })
    .from(automationRuns)
    .where(
      and(
        eq(automationRuns.orgId, orgId),
        eq(automationRuns.automationId, automationId),
        eq(automationRuns.status, "completed"),
        gte(automationRuns.finishedAt, since),
        sql`${automationRuns.event}->'data'->>'chatId' = ${chatId}`,
      ),
    );
  const ids: string[] = [];
  for (const row of rows) {
    for (const result of row.actionResults) {
      if (result.recipients) {
        ids.push(...result.recipients);
      }
    }
  }
  return [...new Set(ids)];
}
