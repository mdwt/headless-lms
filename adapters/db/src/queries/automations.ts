import { sql, type SQL } from "drizzle-orm";
import {
  publicRunEvent,
  type AutomationsQueries,
  type NotificationsScope,
} from "@headless-lms/core/automations";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type { DomainEvent } from "@headless-lms/core/shared/ports";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type {
  AutomationDetail,
  AutomationListItem,
  AutomationRunDetail,
  AutomationRunListItem,
  AutomationRunSort,
  AutomationRunsQuery,
  NotificationDetail,
  NotificationListPage,
  NotificationsQuery,
  NotificationUnreadCounts,
  Page,
  WebhookDetail,
  WebhookListItem,
} from "@headless-lms/core/types";
import {
  getNotification,
  getUnreadCounts,
  listNotifications,
  type AutomationsQueryPorts,
} from "./automations/notifications.js";
import type { QueryDb } from "./db.js";
import { toDate } from "./organizations/sql.js";
import { pageBounds, toPage, type Counted, type PageRequest } from "./page.js";

type AutomationRecord = {
  org_id: string;
  id: string;
  name: string;
  description: string | null;
  triggers: string[];
  actions: AutomationListItem["actions"];
  enabled: boolean;
  filter: AutomationListItem["filter"];
  created_at: Date | string;
  updated_at: Date | string;
};

type WebhookRecord = {
  org_id: string;
  id: string;
  url: string;
  events: string[];
  description: string | null;
  enabled: boolean;
  created_at: Date | string;
  updated_at: Date | string;
};

type RunRecord = Counted & {
  org_id: string;
  id: string;
  automation_id: string;
  trigger: string;
  event_id: string;
  event: DomainEvent;
  status: AutomationRunListItem["status"];
  action_results: AutomationRunListItem["actionResults"];
  started_at: Date | string;
  finished_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
};

function runOrder(sort: AutomationRunSort | undefined): SQL {
  const direction = sort?.startsWith("-") ? sql`desc` : sql`asc`;
  switch (sort?.replace(/^-/, "")) {
    case "startedAt":
      return sql`r.started_at ${direction}`;
    case "finishedAt":
      return sql`r.finished_at ${direction} nulls last`;
    case "status":
      return sql`r.status ${direction}, r.started_at desc`;
    default:
      return sql`r.started_at desc`;
  }
}

export type { AutomationsQueryPorts } from "./automations/notifications.js";
export { DrizzleNotificationTexts } from "./automations/texts.js";

export class DrizzleAutomationsQueries implements AutomationsQueries {
  constructor(
    private readonly db: QueryDb,
    private readonly ports: AutomationsQueryPorts,
  ) {}

  listAutomations(scope: QueryScope): Promise<AutomationListItem[]> {
    return this.readAutomations(scope.orgId);
  }

  async getAutomation(id: string, scope: QueryScope): Promise<AutomationDetail> {
    const [automation] = await this.readAutomations(scope.orgId, id);
    if (!automation) {
      throw new NotFoundError("Automation", id);
    }
    return automation;
  }

  listWebhooks(scope: QueryScope): Promise<WebhookListItem[]> {
    return this.readWebhooks(scope.orgId);
  }

  async getWebhook(id: string, scope: QueryScope): Promise<WebhookDetail> {
    const [webhook] = await this.readWebhooks(scope.orgId, id);
    if (!webhook) {
      throw new NotFoundError("Webhook", id);
    }
    return webhook;
  }

  listAutomationRuns(
    automationId: string,
    query: AutomationRunsQuery,
    scope: QueryScope,
  ): Promise<Page<AutomationRunListItem>> {
    const conditions = [sql`r.automation_id = ${automationId}`];
    if (query.status) {
      conditions.push(sql`r.status = ${query.status}`);
    }
    return this.readRuns(scope.orgId, conditions, runOrder(query.sort), query);
  }

  async getAutomationRun(
    automationId: string,
    runId: string,
    scope: QueryScope,
  ): Promise<AutomationRunDetail> {
    const found = await this.readRuns(
      scope.orgId,
      [sql`r.automation_id = ${automationId}`, sql`r.id = ${runId}`],
      runOrder(undefined),
      { page: 1, pageSize: 1 },
    );
    const [run] = found.rows;
    if (!run) {
      throw new NotFoundError("Automation run", runId);
    }
    return run;
  }

  listNotifications(
    query: NotificationsQuery,
    scope: NotificationsScope,
  ): Promise<NotificationListPage> {
    return listNotifications(this.db, this.ports, query, scope);
  }

  getNotification(notificationId: string, scope: NotificationsScope): Promise<NotificationDetail> {
    return getNotification(this.db, this.ports, notificationId, scope);
  }

  getUnreadCounts(scope: NotificationsScope): Promise<NotificationUnreadCounts> {
    return getUnreadCounts(this.db, this.ports, scope);
  }

  private async readAutomations(orgId: string, id?: string): Promise<AutomationListItem[]> {
    const result = await this.db.execute<AutomationRecord>(sql`
      select a.org_id, a.id, a.name, a.description, a.triggers, a.actions, a.enabled, a.filter,
        a.created_at, a.updated_at
      from automations a
      where a.org_id = ${orgId} and a.kind = 'workflow'
        ${id === undefined ? sql`` : sql`and a.id = ${id}`}
      order by a.created_at desc, a.id
    `);
    return result.rows.map((row) => ({
      orgId: row.org_id,
      id: row.id,
      name: row.name,
      description: row.description,
      triggers: row.triggers,
      actions: row.actions,
      enabled: row.enabled,
      filter: row.filter,
      createdAt: toDate(row.created_at),
      updatedAt: toDate(row.updated_at),
    }));
  }

  private async readWebhooks(orgId: string, id?: string): Promise<WebhookListItem[]> {
    const result = await this.db.execute<WebhookRecord>(sql`
      select a.org_id, a.id, coalesce(a.actions -> 0 -> 'input' ->> 'url', a.name) as url,
        a.triggers as events, a.description, a.enabled, a.created_at, a.updated_at
      from automations a
      where a.org_id = ${orgId} and a.kind = 'webhook'
        ${id === undefined ? sql`` : sql`and a.id = ${id}`}
      order by a.created_at desc, a.id
    `);
    return result.rows.map((row) => ({
      orgId: row.org_id,
      id: row.id,
      url: row.url,
      events: row.events,
      description: row.description,
      enabled: row.enabled,
      createdAt: toDate(row.created_at),
      updatedAt: toDate(row.updated_at),
    }));
  }

  private async readRuns(
    orgId: string,
    conditions: SQL[],
    order: SQL,
    request: PageRequest,
  ): Promise<Page<AutomationRunListItem>> {
    const result = await this.db.execute<RunRecord>(sql`
      with matched as (
        select r.* from automation_runs r
        where r.org_id = ${orgId} and ${sql.join(conditions, sql` and `)}
      ),
      paged as (
        select r.*, (row_number() over (order by ${order}, r.id))::int as ordinal
        from matched r
        order by ordinal
        ${pageBounds(request)}
      )
      select counted.total, paged.ordinal as position,
        paged.org_id, paged.id, paged.automation_id, paged.trigger, paged.event_id, paged.event,
        paged.status, paged.action_results, paged.started_at, paged.finished_at,
        paged.created_at, paged.updated_at
      from (select count(*)::int as total from matched) counted
      left join paged on true
      order by paged.ordinal
    `);
    return toPage(result.rows, request, (row) => ({
      orgId: row.org_id,
      id: row.id,
      automationId: row.automation_id,
      trigger: row.trigger,
      eventId: row.event_id,
      event: publicRunEvent(row.event),
      status: row.status,
      actionResults: row.action_results,
      startedAt: toDate(row.started_at),
      finishedAt: toDate(row.finished_at),
      createdAt: toDate(row.created_at),
      updatedAt: toDate(row.updated_at),
    }));
  }
}
