// automations — Drizzle repositories (implement the core outbound ports).
// Org-scoped: every method takes the domain `organizations.id` and constrains
// its queries to that tenant. `Automation`/`AutomationRun` carry no `orgId`
// column of their own in the domain type (mirrors the `Entitlement` shape) —
// `AutomationRun` is the one exception, since it's the run's own `orgId`
// field the service reads back off `handle`'s event.
import {
  and,
  arrayContains,
  arrayOverlaps,
  asc,
  count,
  desc,
  eq,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { DbExecutor } from "../client.js";
import type {
  Automation,
  AutomationKind,
  AutomationRun,
  AutomationRunsQuery,
  AutomationListQuery,
  AutomationsRepository,
  ListedNotification,
  NewAutomation,
  NewAutomationRun,
  NewDelivery,
  NewNotification,
  NotificationPage,
  Page,
  UnreadCounts,
  UnreadFilter,
  UpdateAutomationInput,
} from "@headless-lms/core/automations";
import type {
  Delivery,
  NotificationFilter,
  NotificationListPage,
  ScheduledAutomation,
  StoredNotification,
} from "@headless-lms/core/types";
import { automations } from "../schema/automations.js";
import type { Logger } from "@headless-lms/core/shared/ports";
import { noopLogger } from "@headless-lms/core/shared/logger";
import { parseSort } from "@headless-lms/core/schemas";
import { contains, containsPattern } from "./contains.js";
import { translateDbErrors } from "./pg-errors.js";
import * as notificationQueries from "./automations/notifications.js";
import * as runQueries from "./automations/runs.js";

const automationSelection = {
  orgId: automations.orgId,
  id: automations.id,
  name: automations.name,
  kind: automations.kind,
  description: automations.description,
  triggers: automations.triggers,
  actions: automations.actions,
  enabled: automations.enabled,
  filter: automations.filter,
  createdAt: automations.createdAt,
  updatedAt: automations.updatedAt,
};

interface AutomationRow {
  orgId: string;
  id: string;
  name: string;
  kind: AutomationKind;
  description: string | null;
  triggers: string[];
  actions: Automation["actions"];
  enabled: boolean;
  filter: Automation["filter"];
  createdAt: Date;
  updatedAt: Date;
}

function toAutomation(row: AutomationRow): Automation {
  return {
    orgId: row.orgId,
    id: row.id,
    name: row.name,
    kind: row.kind,
    description: row.description,
    triggers: row.triggers,
    actions: row.actions,
    enabled: row.enabled,
    filter: row.filter,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class DrizzleAutomationsRepository implements AutomationsRepository {
  constructor(
    private readonly db: DbExecutor,
    private readonly logger: Logger = noopLogger,
  ) {}

  async insert(orgId: string, input: NewAutomation): Promise<Automation> {
    const [inserted] = await this.db
      .insert(automations)
      .values({
        orgId,
        name: input.name,
        kind: input.kind,
        description: input.description,
        triggers: input.triggers,
        actions: input.actions,
        filter: input.filter ?? null,
      })
      .returning({ id: automations.id });
    if (!inserted) {
      throw new Error("failed to insert automation");
    }
    const created = await this.findById(orgId, inserted.id);
    if (!created) {
      throw new Error("failed to load created automation");
    }
    return created;
  }

  async update(
    orgId: string,
    id: string,
    patch: UpdateAutomationInput,
  ): Promise<Automation | null> {
    const set: Record<string, unknown> = { updatedAt: new Date() };
    if (patch.name !== undefined) {
      set.name = patch.name;
    }
    if (patch.description !== undefined) {
      set.description = patch.description;
    }
    if (patch.triggers !== undefined) {
      set.triggers = patch.triggers;
    }
    if (patch.actions !== undefined) {
      set.actions = patch.actions;
    }
    if (patch.enabled !== undefined) {
      set.enabled = patch.enabled;
    }
    if (patch.filter !== undefined) {
      set.filter = patch.filter;
    }

    const [updated] = await this.db
      .update(automations)
      .set(set)
      .where(and(eq(automations.orgId, orgId), eq(automations.id, id)))
      .returning({ id: automations.id });
    if (!updated) {
      return null;
    }
    return this.findById(orgId, id);
  }

  async delete(orgId: string, id: string): Promise<Automation | null> {
    const [deleted] = await this.db
      .delete(automations)
      .where(and(eq(automations.orgId, orgId), eq(automations.id, id)))
      .returning(automationSelection);
    return deleted ? toAutomation(deleted) : null;
  }

  async findById(orgId: string, id: string): Promise<Automation | null> {
    const [row] = await this.db
      .select(automationSelection)
      .from(automations)
      .where(and(eq(automations.orgId, orgId), eq(automations.id, id)))
      .limit(1);
    return row ? toAutomation(row) : null;
  }

  async listByOrg(orgId: string, query: AutomationListQuery): Promise<Page<Automation>> {
    const conditions: SQL[] = [eq(automations.orgId, orgId)];
    if (query.kind) {
      conditions.push(eq(automations.kind, query.kind));
    }
    if (query.enabled !== undefined) {
      conditions.push(eq(automations.enabled, query.enabled));
    }
    if (query.trigger !== undefined) {
      conditions.push(arrayOverlaps(automations.triggers, query.trigger));
    }
    const search = query.search?.trim();
    if (search) {
      const pattern = containsPattern(search);
      const match = or(
        contains(automations.name, search),
        contains(automations.description, search),
        sql`exists (select 1 from unnest(${automations.triggers}) as trigger(key) where trigger.key ilike ${pattern} escape '\\')`,
        ...(query.kind === "webhook"
          ? []
          : [
              sql`exists (select 1 from jsonb_array_elements(${automations.actions}) as action(step) where action.step ->> 'type' ilike ${pattern} escape '\\')`,
            ]),
      );
      if (match) {
        conditions.push(match);
      }
    }
    const where = and(...conditions);
    const { field, direction } = parseSort(query.sort ?? "-createdAt");
    const order = direction === "desc" ? desc : asc;
    const column = {
      name: sql`${automations.name}`,
      createdAt: sql`${automations.createdAt}`,
      updatedAt: sql`${automations.updatedAt}`,
      trigger: sql`coalesce(${automations.triggers}[1], '')`,
      steps: sql`jsonb_array_length(${automations.actions})`,
      triggerCount: sql`cardinality(${automations.triggers})`,
    }[field];
    const [rows, [totalRow]] = await Promise.all([
      this.db
        .select(automationSelection)
        .from(automations)
        .where(where)
        .orderBy(order(column), order(automations.id))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ value: count() }).from(automations).where(where),
    ]);
    return {
      rows: rows.map(toAutomation),
      total: totalRow?.value ?? 0,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async listByTrigger(orgId: string, trigger: string): Promise<Automation[]> {
    const rows = await this.db
      .select(automationSelection)
      .from(automations)
      .where(and(eq(automations.orgId, orgId), arrayContains(automations.triggers, [trigger])))
      .orderBy(desc(automations.createdAt));
    return rows.map(toAutomation);
  }

  async listSchedules(): Promise<ScheduledAutomation[]> {
    const rows = await this.db
      .select({
        orgId: automations.orgId,
        id: automations.id,
        triggers: automations.triggers,
      })
      .from(automations)
      .where(
        and(
          eq(automations.enabled, true),
          sql`exists (select 1 from unnest(${automations.triggers}) as t(trigger) where t.trigger like 'schedule:%')`,
        ),
      );
    const schedules: ScheduledAutomation[] = [];
    for (const row of rows) {
      for (const trigger of row.triggers) {
        if (!trigger.startsWith("schedule:")) {
          continue;
        }
        schedules.push({
          orgId: row.orgId,
          automationId: row.id,
          cron: trigger.slice("schedule:".length),
        });
      }
    }
    return schedules;
  }

  insertRun(orgId: string, run: NewAutomationRun): Promise<AutomationRun | null> {
    return runQueries.insertRun(this.db, orgId, run);
  }

  findRunById(orgId: string, id: string): Promise<AutomationRun | null> {
    return runQueries.findRunById(this.db, orgId, id);
  }

  restartRun(orgId: string, id: string, startedAt: Date): Promise<AutomationRun | null> {
    return runQueries.restartRun(this.db, orgId, id, startedAt);
  }

  recordRunOutcome(
    orgId: string,
    id: string,
    outcome: {
      status: AutomationRun["status"];
      actionResults: AutomationRun["actionResults"];
      finishedAt: Date;
    },
  ): Promise<AutomationRun | null> {
    return runQueries.recordRunOutcome(this.db, orgId, id, outcome);
  }

  listRuns(
    orgId: string,
    automationId: string,
    query: AutomationRunsQuery,
  ): Promise<Page<AutomationRun>> {
    return runQueries.listRuns(this.db, orgId, automationId, query);
  }

  recentRecipients(
    orgId: string,
    automationId: string,
    chatId: string,
    since: Date,
  ): Promise<string[]> {
    return runQueries.recentRecipients(this.db, orgId, automationId, chatId, since);
  }

  insertNotifications(
    orgId: string,
    rows: NewNotification[],
    deliveries: NewDelivery[],
  ): Promise<void> {
    return notificationQueries.insertNotifications(this.db, orgId, rows, deliveries);
  }

  pendingDeliveriesForEvent(orgId: string, sourceEventId: string): Promise<{ id: string }[]> {
    return notificationQueries.pendingDeliveriesForEvent(this.db, orgId, sourceEventId);
  }

  findDelivery(
    orgId: string,
    deliveryId: string,
  ): Promise<{ delivery: Delivery; notification: StoredNotification } | null> {
    return notificationQueries.findDelivery(this.db, orgId, deliveryId);
  }

  markDeliverySent(orgId: string, deliveryId: string, at: Date): Promise<void> {
    return notificationQueries.markDeliverySent(this.db, orgId, deliveryId, at);
  }

  recordDeliveryError(orgId: string, deliveryId: string, error: string): Promise<void> {
    return notificationQueries.recordDeliveryError(this.db, orgId, deliveryId, error);
  }

  markDeliveryFailed(orgId: string, deliveryId: string, error: string): Promise<void> {
    return notificationQueries.markDeliveryFailed(this.db, orgId, deliveryId, error);
  }

  listNotifications(
    orgId: string,
    userId: string,
    filter: NotificationFilter,
    page: NotificationListPage,
  ): Promise<NotificationPage> {
    return notificationQueries.listNotifications(this.db, orgId, userId, filter, page);
  }

  findNotification(
    orgId: string,
    userId: string,
    notificationId: string,
  ): Promise<ListedNotification | null> {
    return notificationQueries.findNotification(this.db, orgId, userId, notificationId);
  }

  unreadCounts(
    orgId: string,
    userId: string,
    filter: UnreadFilter,
    communityIds: string[],
  ): Promise<UnreadCounts> {
    return notificationQueries.unreadCounts(this.db, orgId, userId, filter, communityIds);
  }

  markRead(orgId: string, userId: string, notificationId: string, at: Date): Promise<boolean> {
    return notificationQueries.markRead(this.db, orgId, userId, notificationId, at);
  }

  markAllRead(
    orgId: string,
    userId: string,
    filter: NotificationFilter,
    at: Date,
  ): Promise<number> {
    return notificationQueries.markAllRead(this.db, orgId, userId, filter, at);
  }
}
translateDbErrors(DrizzleAutomationsRepository);
