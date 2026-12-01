// Automations resource schemas. A workflow matches its triggers (domain event
// types and schedules) and runs an ordered list of actions; a webhook delivers
// the events it subscribes to; every run is recorded. Payload shapes are owned
// by @headless-lms/core/schemas; route-local schemas define endpoint-only
// concerns such as params and pagination envelopes.
import { z } from 'zod';
import type { AutomationRunsQuery as DomainAutomationRunsQuery } from '@headless-lms/core/types';
import {
  automationActionSchema,
  automationDetailSchema,
  automationListItemSchema,
  automationRunDetailSchema,
  automationRunListItemSchema,
  automationRunSortSchema,
  automationRunStatusSchema,
  automationTriggerSchema,
  availableActionSchema,
  availableTriggersSchema,
  createAutomationInputSchema,
  createdWebhookSchema,
  createWebhookInputSchema,
  updateAutomationInputSchema,
  updateWebhookInputSchema,
  webhookDetailSchema,
  webhookListItemSchema,
  webhookSecretSchema,
} from '@headless-lms/core/schemas';
import { PageQuery, paginated, type Matches } from './shared.js';

/** One step of an automation: which action, and its input per that action's inputSchema. */
export const AutomationAction = automationActionSchema;
export type AutomationAction = z.infer<typeof AutomationAction>;

/** A domain event type, e.g. `entitlement.created`. */
export const AutomationTrigger = automationTriggerSchema;
export type AutomationTrigger = z.infer<typeof AutomationTrigger>;

export const AutomationListItem = automationListItemSchema;
export type AutomationListItem = z.infer<typeof AutomationListItem>;

export const AutomationList = z.array(AutomationListItem);

export const AutomationDetail = automationDetailSchema;
export type AutomationDetail = z.infer<typeof AutomationDetail>;

export const CreateAutomationBody = createAutomationInputSchema;
export type CreateAutomationBody = z.infer<typeof CreateAutomationBody>;

export const UpdateAutomationBody = updateAutomationInputSchema;
export type UpdateAutomationBody = z.infer<typeof UpdateAutomationBody>;

export const AutomationIdParam = z.object({
  id: z.string().describe('The id of the workflow or webhook.'),
});
export type AutomationIdParam = z.infer<typeof AutomationIdParam>;

export const AutomationRunParams = z.object({
  id: z.string().describe('The id of the workflow or webhook the run belongs to.'),
  runId: z.string().describe('The id of the run.'),
});
export type AutomationRunParams = z.infer<typeof AutomationRunParams>;

/** An action an automation can use: a built-in type (`sendEmail`) or a loaded
 *  integration's own (`<integrationId>.<actionId>`). */
export const AvailableAction = availableActionSchema;
export type AvailableAction = z.infer<typeof AvailableAction>;

/** Which domain events an automation can react to. */
export const AvailableTriggers = availableTriggersSchema;
export type AvailableTriggers = z.infer<typeof AvailableTriggers>;

export const AutomationRunStatus = automationRunStatusSchema;
export type AutomationRunStatus = z.infer<typeof AutomationRunStatus>;

export const AutomationRunListItem = automationRunListItemSchema;
export type AutomationRunListItem = z.infer<typeof AutomationRunListItem>;

export const AutomationRunDetail = automationRunDetailSchema;
export type AutomationRunDetail = z.infer<typeof AutomationRunDetail>;

export const AutomationRunsQuery = z.object({
  page: PageQuery.shape.page,
  pageSize: PageQuery.shape.pageSize,
  status: AutomationRunStatus.optional().describe(
    'Keeps runs with this status: `running`, `completed` or `failed`.',
  ),
  sort: automationRunSortSchema
    .optional()
    .describe(
      'Sort key, with `-` in front for descending; `-startedAt` when absent. `startedAt`: when the run started. `finishedAt`: when it finished, running runs last. `status`: the status in alphabetical order, latest start first within one status.',
    ),
});
export type AutomationRunsQuery = z.infer<typeof AutomationRunsQuery>;
type _AutomationRunsQueryMatches = Matches<DomainAutomationRunsQuery, AutomationRunsQuery>;

export const AutomationRunsPage = paginated(AutomationRunListItem);
export type AutomationRunsPage = z.infer<typeof AutomationRunsPage>;

export const WebhookListItem = webhookListItemSchema;
export type WebhookListItem = z.infer<typeof WebhookListItem>;

export const WebhookList = z.array(WebhookListItem);

export const WebhookDetail = webhookDetailSchema;
export type WebhookDetail = z.infer<typeof WebhookDetail>;

export const CreatedWebhook = createdWebhookSchema;
export type CreatedWebhook = z.infer<typeof CreatedWebhook>;

export const CreateWebhookBody = createWebhookInputSchema;
export type CreateWebhookBody = z.infer<typeof CreateWebhookBody>;

export const UpdateWebhookBody = updateWebhookInputSchema;
export type UpdateWebhookBody = z.infer<typeof UpdateWebhookBody>;

export const WebhookSecret = webhookSecretSchema;
export type WebhookSecret = z.infer<typeof WebhookSecret>;
