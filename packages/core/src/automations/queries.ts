import type { Actor } from '../shared/actor.js';
import { catalogTriggers } from './catalog.js';
import { readsEvent } from './event-permissions.js';
import { SCHEDULE_FIRED } from './run-event.js';
import {
  communityScope,
  contentReach,
  reachOf,
  scopeOf,
  type CommunityScope,
  type ContentReach,
  type PermissionReach,
  type QueryAccess,
  type QueryScope,
} from '../shared/queries.js';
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
  courses: ContentReach;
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
  listMemberNotifications(
    query: NotificationsQuery,
    scope: NotificationsScope,
  ): Promise<NotificationListPage>;
  getMemberNotification(notificationId: string, scope: NotificationsScope): Promise<NotificationDetail>;
  getMemberNotificationUnreadCounts(scope: NotificationsScope): Promise<NotificationUnreadCounts>;
}

function readerScope(actor: Actor): QueryScope {
  actor.permissions.require('automations:read');
  return scopeOf(actor);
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
  return {
    ...communityScope(actor),
    courses: contentReach(actor, 'courses:read', 'courses:moderate'),
    downloads: reachOf(actor, 'downloads:read'),
    events: reachOf(actor, 'events:read'),
    bundles: actor.permissions.has('bundles:read'),
  };
}

export const automationsQueryAccess: QueryAccess<AutomationsQueries> = {
  listAutomations: readerScope,
  getAutomation: readerScope,
  listWebhooks: readerScope,
  getWebhook: readerScope,
  listAutomationRuns: runsScope,
  getAutomationRun: runsScope,
  listMemberNotifications: notificationsScope,
  getMemberNotification: notificationsScope,
  getMemberNotificationUnreadCounts: notificationsScope,
};
