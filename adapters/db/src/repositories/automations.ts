// automations — Drizzle repositories (implement the core outbound ports).
// Org-scoped: every method takes the domain `organizations.id` and constrains
// its queries to that tenant. `Automation`/`AutomationRun` carry no `orgId`
// column of their own in the domain type (mirrors the `Entitlement` shape) —
// `AutomationRun` is the one exception, since it's the run's own `orgId`
// field the service reads back off `handle`'s event.
import { and, arrayContains, desc, eq, sql } from "drizzle-orm";
import type { DbExecutor } from "../client.js";
import type {
  Automation,
  AutomationKind,
  AutomationRun,
  AutomationsRepository,
  NewAutomation,
  NewAutomationRun,
  NewDelivery,
  NewNotification,
  NotificationsAbout,
  NotifiedFilter,
  UpdateAutomationInput,
} from "@headless-lms/core/automations";
import type {
  Delivery,
  NotificationFilter,
  ScheduledAutomation,
  StoredNotification,
} from "@headless-lms/core/types";
import { automations } from "../schema/automations.js";
import type { Logger } from "@headless-lms/core/shared/ports";
import { noopLogger } from "@headless-lms/core/shared/logger";
import { translateDbErrors } from "../sql/pg-errors.js";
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

  usersNotified(orgId: string, filter: NotifiedFilter): Promise<string[]> {
    return notificationQueries.usersNotified(this.db, orgId, filter);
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

  claimDelivery(orgId: string, deliveryId: string): Promise<boolean> {
    return notificationQueries.claimDelivery(this.db, orgId, deliveryId);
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

  unreadSubjectIds(orgId: string, userId: string, about: NotificationsAbout): Promise<string[]> {
    return notificationQueries.unreadSubjectIds(this.db, orgId, userId, about);
  }

  markReadAbout(
    orgId: string,
    userId: string,
    about: NotificationsAbout,
    at: Date,
  ): Promise<number> {
    return notificationQueries.markReadAbout(this.db, orgId, userId, about, at);
  }
}
translateDbErrors(DrizzleAutomationsRepository);
