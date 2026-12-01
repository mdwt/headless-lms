import { communityReach, type CommunityScope } from '../discussion/index.js';
import type { Actor } from '../shared/actor.js';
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

export interface AutomationsQueries {
  listAutomations(query: AutomationsQuery, scope: QueryScope): Promise<Page<AutomationListItem>>;
  getAutomation(id: string, scope: QueryScope): Promise<AutomationDetail>;
  listWebhooks(query: WebhooksQuery, scope: QueryScope): Promise<Page<WebhookListItem>>;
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
  listAutomationRuns: readerScope,
  getAutomationRun: readerScope,
  listNotifications: notificationsScope,
  getNotification: notificationsScope,
  getUnreadCounts: notificationsScope,
};
