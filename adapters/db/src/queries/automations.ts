import { sql, type SQL } from "drizzle-orm";
import {
  publicRunEvent,
  type AutomationsQueries,
  type NotificationsScope,
  type RunsScope,
} from "@headless-lms/core/automations";
import type { FileUrls } from "@headless-lms/core/assets";
import type { OrgRoleSet } from "@headless-lms/core/organizations";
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
  AutomationSort,
  AutomationsQuery,
  NotificationDetail,
  NotificationListPage,
  NotificationsQuery,
  NotificationUnreadCounts,
  Page,
  WebhookDetail,
  WebhookListItem,
  WebhookSort,
  WebhooksQuery,
} from "@headless-lms/core/types";
import { getNotification, getUnreadCounts, listNotifications } from "./automations/notifications.js";
import { contains } from "../sql/contains.js";
import type { QueryDb } from "./db.js";
import { pageBounds, toPage, type Counted, type PageRequest } from "./page.js";
import { textArray, toDate } from "../sql/values.js";

export interface AutomationsQueryPorts {
  roles: OrgRoleSet;
  fileUrls: Pick<FileUrls, "publicImage">;
}

type AutomationRecord = Counted & {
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

type WebhookRecord = Counted & {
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

function automationOrder(sort: AutomationSort = "-createdAt"): SQL {
  const direction = sort.startsWith("-") ? sql`desc` : sql`asc`;
  switch (sort.replace(/^-/, "")) {
    case "name":
      return sql`lower(a.name) ${direction}`;
    case "trigger":
      return sql`lower(coalesce(a.triggers[1], '')) ${direction}`;
    case "steps":
      return sql`jsonb_array_length(a.actions) ${direction}`;
    case "updatedAt":
      return sql`a.updated_at ${direction}`;
    default:
      return sql`a.created_at ${direction}`;
  }
}

function webhookOrder(sort: WebhookSort = "-createdAt"): SQL {
  const direction = sort.startsWith("-") ? sql`desc` : sql`asc`;
  switch (sort.replace(/^-/, "")) {
    case "url":
      return sql`lower(a.url) ${direction}`;
    case "events":
      return sql`cardinality(a.events) ${direction}`;
    case "updatedAt":
      return sql`a.updated_at ${direction}`;
    default:
      return sql`a.created_at ${direction}`;
  }
}

function anyContains(values: SQL, search: string): SQL {
  return sql`exists (select 1 from unnest(${values}) as ac_value(text) where ${contains(sql`ac_value.text`, search)})`;
}

function automationConditions(query: Partial<AutomationsQuery>): SQL[] {
  const conditions: SQL[] = [];
  const search = query.search?.trim();
  if (search) {
    conditions.push(sql`(
      ${contains(sql`a.name`, search)}
      or ${contains(sql`coalesce(a.description, '')`, search)}
      or ${anyContains(sql`a.triggers`, search)}
      or exists (
        select 1 from jsonb_array_elements(a.actions) as ac_action(step)
        where ${contains(sql`ac_action.step ->> 'type'`, search)}
      )
    )`);
  }
  if (query.enabled !== undefined) {
    conditions.push(sql`a.enabled = ${query.enabled}`);
  }
  if (query.trigger?.length) {
    conditions.push(sql`a.triggers && ${textArray(query.trigger)}`);
  }
  return conditions;
}

function webhookConditions(query: Partial<WebhooksQuery>): SQL[] {
  const conditions: SQL[] = [];
  const search = query.search?.trim();
  if (search) {
    conditions.push(sql`(
      ${contains(sql`a.url`, search)}
      or ${contains(sql`coalesce(a.description, '')`, search)}
      or ${anyContains(sql`a.events`, search)}
    )`);
  }
  if (query.enabled !== undefined) {
    conditions.push(sql`a.enabled = ${query.enabled}`);
  }
  if (query.event?.length) {
    conditions.push(sql`a.events && ${textArray(query.event)}`);
  }
  return conditions;
}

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


export class DrizzleAutomationsQueries implements AutomationsQueries {
  constructor(
    private readonly db: QueryDb,
    private readonly ports: AutomationsQueryPorts,
  ) {}

  listAutomations(query: AutomationsQuery, scope: QueryScope): Promise<Page<AutomationListItem>> {
    const { page, pageSize, ...filter } = query;
    return this.readAutomations(scope.orgId, filter, { page, pageSize });
  }

  async getAutomation(id: string, scope: QueryScope): Promise<AutomationDetail> {
    const { rows } = await this.readAutomations(scope.orgId, { id }, { page: 1, pageSize: 1 });
    const [automation] = rows;
    if (!automation) {
      throw new NotFoundError("Automation", id);
    }
    return automation;
  }

  listWebhooks(query: WebhooksQuery, scope: QueryScope): Promise<Page<WebhookListItem>> {
    const { page, pageSize, ...filter } = query;
    return this.readWebhooks(scope.orgId, filter, { page, pageSize });
  }

  async getWebhook(id: string, scope: QueryScope): Promise<WebhookDetail> {
    const { rows } = await this.readWebhooks(scope.orgId, { id }, { page: 1, pageSize: 1 });
    const [webhook] = rows;
    if (!webhook) {
      throw new NotFoundError("Webhook", id);
    }
    return webhook;
  }

  listAutomationRuns(
    automationId: string,
    query: AutomationRunsQuery,
    scope: RunsScope,
  ): Promise<Page<AutomationRunListItem>> {
    const conditions = [
      sql`r.automation_id = ${automationId}`,
      sql`r.trigger = any(${textArray(scope.triggers)})`,
    ];
    if (query.status) {
      conditions.push(sql`r.status = ${query.status}`);
    }
    return this.readRuns(scope.orgId, conditions, runOrder(query.sort), query);
  }

  async getAutomationRun(runId: string, scope: RunsScope): Promise<AutomationRunDetail> {
    const found = await this.readRuns(
      scope.orgId,
      [sql`r.id = ${runId}`, sql`r.trigger = any(${textArray(scope.triggers)})`],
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

  private async readAutomations(
    orgId: string,
    filter: Omit<Partial<AutomationsQuery>, "page" | "pageSize"> & { id?: string },
    request: PageRequest,
  ): Promise<Page<AutomationListItem>> {
    const conditions = automationConditions(filter);
    if (filter.id !== undefined) {
      conditions.push(sql`a.id = ${filter.id}`);
    }
    const result = await this.db.execute<AutomationRecord>(sql`
      with matched as (
        select a.* from automations a
        where a.org_id = ${orgId} and a.kind = 'workflow'
          ${conditions.length > 0 ? sql`and ${sql.join(conditions, sql` and `)}` : sql``}
      ),
      paged as (
        select a.*, (row_number() over (order by ${automationOrder(filter.sort)}, a.id))::int as ordinal
        from matched a
        order by ordinal
        ${pageBounds(request)}
      )
      select counted.total, paged.ordinal as position,
        paged.org_id, paged.id, paged.name, paged.description, paged.triggers, paged.actions,
        paged.enabled, paged.filter, paged.created_at, paged.updated_at
      from (select count(*)::int as total from matched) counted
      left join paged on true
      order by paged.ordinal
    `);
    return toPage(result.rows, request, (row) => ({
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

  private async readWebhooks(
    orgId: string,
    filter: Omit<Partial<WebhooksQuery>, "page" | "pageSize"> & { id?: string },
    request: PageRequest,
  ): Promise<Page<WebhookListItem>> {
    const conditions = webhookConditions(filter);
    if (filter.id !== undefined) {
      conditions.push(sql`a.id = ${filter.id}`);
    }
    const result = await this.db.execute<WebhookRecord>(sql`
      with webhook as (
        select w.org_id, w.id, coalesce(w.actions -> 0 -> 'input' ->> 'url', w.name) as url,
          w.triggers as events, w.description, w.enabled, w.created_at, w.updated_at
        from automations w
        where w.org_id = ${orgId} and w.kind = 'webhook'
      ),
      matched as (
        select a.* from webhook a
        ${conditions.length > 0 ? sql`where ${sql.join(conditions, sql` and `)}` : sql``}
      ),
      paged as (
        select a.*, (row_number() over (order by ${webhookOrder(filter.sort)}, a.id))::int as ordinal
        from matched a
        order by ordinal
        ${pageBounds(request)}
      )
      select counted.total, paged.ordinal as position,
        paged.org_id, paged.id, paged.url, paged.events, paged.description, paged.enabled,
        paged.created_at, paged.updated_at
      from (select count(*)::int as total from matched) counted
      left join paged on true
      order by paged.ordinal
    `);
    return toPage(result.rows, request, (row) => ({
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
