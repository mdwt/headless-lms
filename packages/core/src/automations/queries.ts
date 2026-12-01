import { communityReach, type CommunityScope } from '../discussion/index.js';
import type { Actor } from '../shared/actor.js';
import { catalogTriggers } from './catalog.js';
import { readsEvent } from './event-permissions.js';
import { SCHEDULE_FIRED } from './run-event.js';
import type { PermissionReach, QueryAccess, QueryScope } from '../shared/queries.js';
import type {
  AutomationDetail,
  AutomationListItem,
  AutomationRunDetail,
  AutomationRunListItem,
  AutomationRunsQuery,
  AutomationsQuery,
  NotificationDetail,
  NotificationListPage,
  NotificationsQuery,
  NotificationUnreadCounts,
  Page,
  WebhookDetail,
  WebhookListItem,
  WebhooksQuery,
} from '../types/index.js';

export interface NotificationsScope extends CommunityScope {
  courses: { reads: PermissionReach; moderates: PermissionReach };
  downloads: PermissionReach;
  events: PermissionReach;
  bundles: boolean;
}

export interface RunsScope extends QueryScope {
  triggers: string[];
}

export interface AutomationsQueries {
  listAutomations(query: AutomationsQuery, scope: QueryScope): Promise<Page<AutomationListItem>>;
  getAutomation(id: string, scope: QueryScope): Promise<AutomationDetail>;
  listWebhooks(query: WebhooksQuery, scope: QueryScope): Promise<Page<WebhookListItem>>;
  getWebhook(id: string, scope: QueryScope): Promise<WebhookDetail>;
  listAutomationRuns(
    automationId: string,
    query: AutomationRunsQuery,
    scope: RunsScope,
  ): Promise<Page<AutomationRunListItem>>;
  getAutomationRun(runId: string, scope: RunsScope): Promise<AutomationRunDetail>;
  listNotifications(
    query: NotificationsQuery,
    scope: NotificationsScope,
  ): Promise<NotificationListPage>;
  getNotification(notificationId: string, scope: NotificationsScope): Promise<NotificationDetail>;
  getUnreadCounts(scope: NotificationsScope): Promise<NotificationUnreadCounts>;
}

function readerScope(actor: Actor): QueryScope {
  actor.permissions.require('automations:read');
  return { orgId: actor.orgId, viewerId: actor.id };
}

function runsScope(actor: Actor): RunsScope {
  return {
    ...readerScope(actor),
    triggers: [...catalogTriggers().map((trigger) => trigger.type), SCHEDULE_FIRED].filter((type) =>
      readsEvent(actor, type),
    ),
  };
}

function notificationsScope(actor: Actor): NotificationsScope {
  const can = actor.permissions;
  return {
    orgId: actor.orgId,
    viewerId: actor.id,
    communities: communityReach(actor),
    courses: { reads: can.where('courses:read'), moderates: can.where('courses:moderate') },
    downloads: can.where('downloads:read'),
    events: can.where('events:read'),
    bundles: can.has('bundles:read'),
  };
}

export const automationsQueryAccess: QueryAccess<AutomationsQueries> = {
  listAutomations: readerScope,
  getAutomation: readerScope,
  listWebhooks: readerScope,
  getWebhook: readerScope,
  listAutomationRuns: runsScope,
  getAutomationRun: runsScope,
  listNotifications: notificationsScope,
  getNotification: notificationsScope,
  getUnreadCounts: notificationsScope,
};
