// Automations resource schemas. A workflow matches its triggers (domain event
// types and schedules) and runs an ordered list of actions; a webhook delivers
// the events it subscribes to; every run is recorded. Payload shapes are owned
// by @headless-lms/core/schemas; route-local schemas define endpoint-only
// concerns such as params and pagination envelopes.
import { z } from 'zod';
import type {
  AutomationRunsQuery as DomainAutomationRunsQuery,
  AutomationsQuery as DomainAutomationsQuery,
  WebhooksQuery as DomainWebhooksQuery,
} from '@headless-lms/core/types';
import {
  automationActionSchema,
  automationDetailSchema,
  automationListItemSchema,
  automationRunDetailSchema,
  automationRunListItemSchema,
  automationRunSortSchema,
  automationRunStatusSchema,
  automationSortSchema,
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
  webhookSortSchema,
} from '@headless-lms/core/schemas';
import { PageQuery, manyOf, paginated, queryBoolean, type Matches } from './shared.js';

/** One step of an automation: which action, and its input per that action's inputSchema. */
export const AutomationAction = automationActionSchema;
export type AutomationAction = z.infer<typeof AutomationAction>;

/** A domain event type, e.g. `entitlement.created`. */
export const AutomationTrigger = automationTriggerSchema;
export type AutomationTrigger = z.infer<typeof AutomationTrigger>;

export const AutomationListItem = automationListItemSchema;
export type AutomationListItem = z.infer<typeof AutomationListItem>;

export const AutomationsQuery = z.strictObject({
  page: PageQuery.shape.page,
  pageSize: PageQuery.shape.pageSize,
  search: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe(
      'Keeps workflows whose name, description, a trigger or the type of an action contains this text, ignoring case.',
    ),
  enabled: queryBoolean()
    .optional()
    .describe('`true` keeps enabled workflows, `false` disabled ones.'),
  trigger: manyOf(automationTriggerSchema)
    .optional()
    .describe(
      'Keeps workflows with at least one of these triggers: an event type or a `schedule:` trigger. Repeat the parameter or separate the values with commas.',
    ),
  sort: automationSortSchema
    .optional()
    .describe(
      'Sort key, with `-` in front for descending; `-createdAt` when absent. `name`: the name, ignoring case. `trigger`: the first trigger, ignoring case. `steps`: how many actions. `createdAt` and `updatedAt`: that time.',
    ),
});
export type AutomationsQuery = z.infer<typeof AutomationsQuery>;
type _AutomationsQueryMatches = Matches<DomainAutomationsQuery, AutomationsQuery>;

export const AutomationsPage = paginated(AutomationListItem);
export type AutomationsPage = z.infer<typeof AutomationsPage>;

export const AutomationDetail = automationDetailSchema;
export type AutomationDetail = z.infer<typeof AutomationDetail>;

export const CreateAutomationBody = createAutomationInputSchema.strict();
export type CreateAutomationBody = z.infer<typeof CreateAutomationBody>;

export const UpdateAutomationBody = updateAutomationInputSchema.strict();
export type UpdateAutomationBody = z.infer<typeof UpdateAutomationBody>;

export const AutomationIdParam = z.object({
  automationId: z.string().describe('The id of the workflow.'),
});
export type AutomationIdParam = z.infer<typeof AutomationIdParam>;

export const WebhookIdParam = z.object({
  webhookId: z.string().describe('The id of the webhook.'),
});
export type WebhookIdParam = z.infer<typeof WebhookIdParam>;

export const AutomationRunParams = z.object({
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

export const AutomationRunsQuery = z.strictObject({
  page: PageQuery.shape.page,
  pageSize: PageQuery.shape.pageSize,
  status: manyOf(AutomationRunStatus)
    .optional()
    .describe(
      'Keeps runs with one of these statuses: `running`, `completed` or `failed`. Repeat the parameter or separate the values with commas.',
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

export const WebhooksQuery = z.strictObject({
  page: PageQuery.shape.page,
  pageSize: PageQuery.shape.pageSize,
  search: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe(
      'Keeps webhooks whose URL, description or a subscribed event contains this text, ignoring case.',
    ),
  enabled: queryBoolean()
    .optional()
    .describe('`true` keeps enabled webhooks, `false` disabled ones.'),
  event: manyOf(automationTriggerSchema)
    .optional()
    .describe(
      'Keeps webhooks subscribed to at least one of these event types. Repeat the parameter or separate the values with commas.',
    ),
  sort: webhookSortSchema
    .optional()
    .describe(
      'Sort key, with `-` in front for descending; `-createdAt` when absent. `url`: the URL, ignoring case. `events`: how many events it is subscribed to. `createdAt` and `updatedAt`: that time.',
    ),
});
export type WebhooksQuery = z.infer<typeof WebhooksQuery>;
type _WebhooksQueryMatches = Matches<DomainWebhooksQuery, WebhooksQuery>;

export const WebhooksPage = paginated(WebhookListItem);
export type WebhooksPage = z.infer<typeof WebhooksPage>;

export const WebhookDetail = webhookDetailSchema;
export type WebhookDetail = z.infer<typeof WebhookDetail>;

export const CreatedWebhook = createdWebhookSchema;
export type CreatedWebhook = z.infer<typeof CreatedWebhook>;

export const CreateWebhookBody = createWebhookInputSchema.strict();
export type CreateWebhookBody = z.infer<typeof CreateWebhookBody>;

export const UpdateWebhookBody = updateWebhookInputSchema.strict();
export type UpdateWebhookBody = z.infer<typeof UpdateWebhookBody>;

export const WebhookSecret = webhookSecretSchema;
export type WebhookSecret = z.infer<typeof WebhookSecret>;
