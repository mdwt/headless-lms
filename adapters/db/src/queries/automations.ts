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
import { getMemberNotification, getMemberNotificationUnreadCounts, listMemberNotifications } from "./automations/notifications.js";
import { contains } from "../sql/contains.js";
import type { QueryDb } from "./db.js";
import { pagedSelect, toPage, type Counted, type PageRequest } from "./page.js";
import { textArray, toDate } from "../sql/values.js";
import { translateDbErrors } from "../sql/pg-errors.js";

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
      return sql`lower(m.name) ${direction}`;
    case "trigger":
      return sql`lower(coalesce(m.triggers[1], '')) ${direction}`;
    case "steps":
      return sql`jsonb_array_length(m.actions) ${direction}`;
    case "updatedAt":
      return sql`m.updated_at ${direction}`;
    default:
      return sql`m.created_at ${direction}`;
  }
}

function webhookOrder(sort: WebhookSort = "-createdAt"): SQL {
  const direction = sort.startsWith("-") ? sql`desc` : sql`asc`;
  switch (sort.replace(/^-/, "")) {
    case "url":
      return sql`lower(m.url) ${direction}`;
    case "events":
      return sql`cardinality(m.events) ${direction}`;
    case "updatedAt":
      return sql`m.updated_at ${direction}`;
    default:
      return sql`m.created_at ${direction}`;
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
      return sql`m.started_at ${direction}`;
    case "finishedAt":
      return sql`m.finished_at ${direction} nulls last`;
    case "status":
      return sql`m.status ${direction}, m.started_at desc`;
    default:
      return sql`m.started_at desc`;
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

  async listAutomationRuns(
    automationId: string,
    query: AutomationRunsQuery,
    scope: RunsScope,
  ): Promise<Page<AutomationRunListItem>> {
    const found = await this.db.execute<{ found: number }>(sql`
      select 1 as found from automations
      where org_id = ${scope.orgId} and id = ${automationId}
      union all
      select 1 as found from automation_runs
      where org_id = ${scope.orgId} and automation_id = ${automationId}
      limit 1
    `);
    if (found.rows.length === 0) {
      throw new NotFoundError("Automation", automationId);
    }
    const conditions = [
      sql`r.automation_id = ${automationId}`,
      sql`r.trigger = any(${textArray(scope.triggers)})`,
    ];
    if (query.status?.length) {
      conditions.push(sql`r.status = any(${textArray(query.status)})`);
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

  listMemberNotifications(
    query: NotificationsQuery,
    scope: NotificationsScope,
  ): Promise<NotificationListPage> {
    return listMemberNotifications(this.db, this.ports, query, scope);
  }

  getMemberNotification(notificationId: string, scope: NotificationsScope): Promise<NotificationDetail> {
    return getMemberNotification(this.db, this.ports, notificationId, scope);
  }

  getMemberNotificationUnreadCounts(scope: NotificationsScope): Promise<NotificationUnreadCounts> {
    return getMemberNotificationUnreadCounts(this.db, this.ports, scope);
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
      ${pagedSelect({
        from: sql`matched`,
        key: sql`m.*`,
        orderBy: sql`${automationOrder(filter.sort)}, m.id`,
        request,
        columns: sql`paged.org_id, paged.id, paged.name, paged.description, paged.triggers,
          paged.actions, paged.enabled, paged.filter, paged.created_at, paged.updated_at`,
      })}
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
      ${pagedSelect({
        from: sql`matched`,
        key: sql`m.*`,
        orderBy: sql`${webhookOrder(filter.sort)}, m.id`,
        request,
        columns: sql`paged.org_id, paged.id, paged.url, paged.events, paged.description,
          paged.enabled, paged.created_at, paged.updated_at`,
      })}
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
        select r.id, r.status, r.started_at, r.finished_at from automation_runs r
        where r.org_id = ${orgId} and ${sql.join(conditions, sql` and `)}
      ),
      ${pagedSelect({
        from: sql`matched`,
        orderBy: sql`${order}, m.id`,
        request,
        columns: sql`run.org_id, paged.id, run.automation_id, run.trigger, run.event_id,
          run.event, run.status, run.action_results, run.started_at, run.finished_at,
          run.created_at, run.updated_at`,
        joins: sql`left join automation_runs run on run.org_id = ${orgId} and run.id = paged.id`,
      })}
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

translateDbErrors(DrizzleAutomationsQueries);
