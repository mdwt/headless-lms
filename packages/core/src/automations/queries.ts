import type { PermissionReach } from '../content/index.js';
import type { Actor } from '../shared/actor.js';
import type { QueryAccess, QueryScope } from '../shared/queries.js';
import type {
  AutomationDetail,
  AutomationListItem,
  AutomationRunDetail,
  AutomationRunListItem,
  AutomationRunsQuery,
  NotificationDetail,
  NotificationListPage,
  NotificationsQuery,
  NotificationUnreadCounts,
  Page,
  WebhookDetail,
  WebhookListItem,
} from '../types/index.js';

export interface NotificationsScope extends QueryScope {
  reads: {
    course: PermissionReach;
    download: PermissionReach;
    event: PermissionReach;
    community: PermissionReach;
    bundles: boolean;
  };
  moderates: {
    course: PermissionReach;
    community: PermissionReach;
  };
}

export interface AutomationsQueries {
  listAutomations(scope: QueryScope): Promise<AutomationListItem[]>;
  getAutomation(id: string, scope: QueryScope): Promise<AutomationDetail>;
  listWebhooks(scope: QueryScope): Promise<WebhookListItem[]>;
  getWebhook(id: string, scope: QueryScope): Promise<WebhookDetail>;
  listAutomationRuns(
    automationId: string,
    query: AutomationRunsQuery,
    scope: QueryScope,
  ): Promise<Page<AutomationRunListItem>>;
  getAutomationRun(
    automationId: string,
    runId: string,
    scope: QueryScope,
  ): Promise<AutomationRunDetail>;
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

function notificationsScope(actor: Actor): NotificationsScope {
  const can = actor.permissions;
  return {
    orgId: actor.orgId,
    viewerId: actor.id,
    reads: {
      course: can.where('courses:read'),
      download: can.where('downloads:read'),
      event: can.where('events:read'),
      community: can.where('communities:read'),
      bundles: can.has('bundles:read'),
    },
    moderates: {
      course: can.where('courses:moderate'),
      community: can.where('communities:moderate'),
    },
  };
}

export const automationsQueryAccess: QueryAccess<AutomationsQueries> = {
  listAutomations: readerScope,
  getAutomation: readerScope,
  listWebhooks: readerScope,
  getWebhook: readerScope,
  listAutomationRuns: readerScope,
  getAutomationRun: readerScope,
  listNotifications: notificationsScope,
  getNotification: notificationsScope,
  getUnreadCounts: notificationsScope,
};
