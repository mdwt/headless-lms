import type { Actor } from '../shared/actor.js';
import type { QueryAccess, QueryScope } from '../shared/queries.js';
import type {
  AutomationDetail,
  AutomationListItem,
  AutomationRunDetail,
  AutomationRunListItem,
  AutomationRunsQuery,
  Page,
  WebhookDetail,
  WebhookListItem,
} from '../types/index.js';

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
}

function readerScope(actor: Actor): QueryScope {
  actor.permissions.require('automations:read');
  return { orgId: actor.orgId, viewerId: actor.id };
}

export const automationsQueryAccess: QueryAccess<AutomationsQueries> = {
  listAutomations: readerScope,
  getAutomation: readerScope,
  listWebhooks: readerScope,
  getWebhook: readerScope,
  listAutomationRuns: readerScope,
  getAutomationRun: readerScope,
};
