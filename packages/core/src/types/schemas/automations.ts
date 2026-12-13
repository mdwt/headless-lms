import { z } from 'zod';
import { isPublicHostname } from '../../shared/network.js';
import {
  domainEventSchema,
  idSchema,
  isoDateStringSchema,
  jsonRecordSchema,
  jsonValueSchema,
} from './shared.js';

export const MAX_AUTOMATION_TRIGGERS = 20;
export const MAX_AUTOMATION_ACTIONS = 20;
export const MAX_WEBHOOK_EVENTS = 100;
export const MAX_WEBHOOK_URL_LENGTH = 2048;

export const automationTriggerSchema = z.string().trim().min(1);
export type AutomationTrigger = z.infer<typeof automationTriggerSchema>;

export const automationTriggersSchema = z
  .array(automationTriggerSchema)
  .min(1)
  .max(MAX_AUTOMATION_TRIGGERS);

export const automationKindSchema = z.enum(['workflow', 'webhook']);
export type AutomationKind = z.infer<typeof automationKindSchema>;

export const automationActionSchema = z
  .object({
    type: z.string().trim().min(1),
    input: jsonRecordSchema,
  })
  .strict();
export type AutomationAction = z.infer<typeof automationActionSchema>;

export const automationSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    name: z.string(),
    kind: automationKindSchema,
    description: z.string().nullable(),
    triggers: z.array(automationTriggerSchema),
    actions: z.array(automationActionSchema),
    enabled: z.boolean(),
    filter: jsonRecordSchema.nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type Automation = z.output<typeof automationSchema>;
export type AutomationInput = z.input<typeof automationSchema>;

export const createAutomationInputSchema = z
  .object({
    name: z.string().max(200),
    description: z.string().max(1000).optional(),
    triggers: automationTriggersSchema.describe(
      'What starts the workflow: event types the system emits, and schedules written as `schedule:` followed by a cron expression. Duplicates are dropped.',
    ),
    actions: z
      .array(automationActionSchema)
      .min(1)
      .max(MAX_AUTOMATION_ACTIONS)
      .describe(
        'The steps, run in this order. Each names an action type and gives its `input`, free-form JSON in the shape the input schema of that action type declares.',
      ),
    filter: jsonRecordSchema
      .nullable()
      .optional()
      .describe(
        'Free-form JSON: fields the data of the trigger event must equal for the workflow to run. Null or absent runs it for every event of its triggers.',
      ),
  })
  .strict();
export type CreateAutomationInput = z.infer<typeof createAutomationInputSchema>;

export const updateAutomationInputSchema = createAutomationInputSchema.partial().extend({
  enabled: z.boolean().optional().describe('A disabled workflow starts no runs.'),
});
export type UpdateAutomationInput = z.infer<typeof updateAutomationInputSchema>;

export const automationListItemSchema = z
  .object({
    orgId: idSchema.describe('The organization the workflow belongs to.'),
    id: idSchema,
    name: z.string(),
    description: z.string().nullable().describe('Null when none was given.'),
    triggers: z
      .array(automationTriggerSchema)
      .describe(
        'What starts the workflow: event types such as `entitlement.created`, and schedules written as `schedule:` followed by a cron expression.',
      ),
    actions: z
      .array(
        z
          .object({
            type: z
              .string()
              .describe(
                'The action type: a built-in one such as `sendEmail`, or `<integrationId>.<actionId>` for an action of an integration.',
              ),
            input: jsonRecordSchema.describe(
              'Free-form JSON: the settings of this step, in the shape the input schema of its action type declares.',
            ),
          })
          .strict(),
      )
      .describe('The steps of the workflow, run in this order.'),
    enabled: z.boolean().describe('A disabled workflow starts no runs.'),
    filter: jsonRecordSchema
      .nullable()
      .describe(
        'Free-form JSON: fields the data of the trigger event must equal for the workflow to run. Null runs it for every event of its triggers.',
      ),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type AutomationListItem = z.infer<typeof automationListItemSchema>;

export const automationDetailSchema = automationListItemSchema;
export type AutomationDetail = z.infer<typeof automationDetailSchema>;

export const automationRunStatusSchema = z.enum(['running', 'completed', 'failed']);
export type AutomationRunStatus = z.infer<typeof automationRunStatusSchema>;

export const automationRunSortSchema = z.enum([
  'startedAt',
  '-startedAt',
  'finishedAt',
  '-finishedAt',
  'status',
  '-status',
]);
export type AutomationRunSort = z.infer<typeof automationRunSortSchema>;

export const automationRunsQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    status: z.array(automationRunStatusSchema).optional(),
    sort: automationRunSortSchema.optional(),
  })
  .strict();
export type AutomationRunsQuery = z.infer<typeof automationRunsQuerySchema>;

export const automationSortSchema = z.enum([
  'name',
  '-name',
  'trigger',
  '-trigger',
  'steps',
  '-steps',
  'createdAt',
  '-createdAt',
  'updatedAt',
  '-updatedAt',
]);
export type AutomationSort = z.infer<typeof automationSortSchema>;

export const automationsQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    search: z.string().optional(),
    enabled: z.boolean().optional(),
    trigger: z.array(automationTriggerSchema).optional(),
    sort: automationSortSchema.optional(),
  })
  .strict();
export type AutomationsQuery = z.infer<typeof automationsQuerySchema>;

export const webhookSortSchema = z.enum([
  'url',
  '-url',
  'events',
  '-events',
  'createdAt',
  '-createdAt',
  'updatedAt',
  '-updatedAt',
]);
export type WebhookSort = z.infer<typeof webhookSortSchema>;

export const webhooksQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    search: z.string().optional(),
    enabled: z.boolean().optional(),
    event: z.array(automationTriggerSchema).optional(),
    sort: webhookSortSchema.optional(),
  })
  .strict();
export type WebhooksQuery = z.infer<typeof webhooksQuerySchema>;

export const automationActionResultSchema = z
  .object({
    index: z.number().int().min(0).describe('The position of the action in the workflow, from 0.'),
    type: z.string().trim().min(1).describe('The action type that ran.'),
    status: z.enum(['completed', 'failed']),
    error: z
      .string()
      .optional()
      .describe(
        'Why the action failed, or which recipients a completed action could not deliver to. Absent when nothing went wrong.',
      ),
    recipients: z
      .array(z.string())
      .optional()
      .describe('The org user ids the action delivered to. Absent when it had no recipients.'),
  })
  .strict();
export type AutomationActionResult = z.infer<typeof automationActionResultSchema>;

export const automationRunSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    automationId: idSchema,
    trigger: automationTriggerSchema,
    eventId: idSchema,
    event: domainEventSchema,
    status: automationRunStatusSchema,
    actionResults: z.array(automationActionResultSchema),
    startedAt: z.coerce.date(),
    finishedAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type AutomationRun = z.output<typeof automationRunSchema>;
export type AutomationRunInput = z.input<typeof automationRunSchema>;

export const automationRunEventSchema = z
  .object({
    type: z.string().describe('The event type, such as `entitlement.created`.'),
    version: z.number().int().positive().describe('The version of the event type.'),
    id: idSchema.describe('The event id. A webhook delivery carries it as `webhook-id`.'),
    orgId: idSchema,
    occurredAt: isoDateStringSchema.describe('When the event happened.'),
    data: jsonValueSchema.describe(
      'Free-form JSON: the fields a webhook delivery of this event type carries. Null when the event type has no public fields or the stored event does not fit them.',
    ),
  })
  .strict();
export type AutomationRunEvent = z.infer<typeof automationRunEventSchema>;

export const automationRunListItemSchema = z
  .object({
    orgId: idSchema.describe('The organization the run belongs to.'),
    id: idSchema,
    automationId: idSchema.describe(
      'The workflow or webhook that ran. Its runs stay after it is deleted.',
    ),
    trigger: z.string().describe('The event type that started the run.'),
    eventId: idSchema.describe('The id of the event that started the run.'),
    event: automationRunEventSchema.describe(
      'The event that started the run, as a webhook delivery of it carries it. Its `data` is free-form JSON: the public fields of that event type, or null when the type has none or the stored event does not fit them.',
    ),
    status: automationRunStatusSchema.describe(
      '`running` until every action finished; `completed` when all of them succeeded, `failed` otherwise.',
    ),
    actionResults: z
      .array(automationActionResultSchema)
      .describe('One result per action that ran, in order. Empty while the run is running.'),
    startedAt: z.coerce.date(),
    finishedAt: z.coerce.date().nullable().describe('Null while the run is running.'),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type AutomationRunListItem = z.infer<typeof automationRunListItemSchema>;

export const automationRunDetailSchema = automationRunListItemSchema;
export type AutomationRunDetail = z.infer<typeof automationRunDetailSchema>;

export const availableActionSchema = z
  .object({
    type: z
      .string()
      .trim()
      .min(1)
      .describe(
        "The action type a workflow step names, such as `sendEmail`. An integration's actions are `integrationId.actionId`, such as `slack.postToChannel`.",
      ),
    description: z.string().describe('One line on what the action does.'),
    inputSchema: jsonRecordSchema.describe(
      "Free-form JSON: the JSON Schema of the step's `input`.",
    ),
    source: z
      .string()
      .describe(
        '`system` for a built-in action, otherwise the id of the integration that adds it.',
      ),
  })
  .strict();
export type AvailableAction = z.infer<typeof availableActionSchema>;
export type AvailableActions = AvailableAction[];

export const availableTriggersSchema = z
  .object({
    triggers: z
      .array(
        z
          .object({
            type: z
              .string()
              .trim()
              .min(1)
              .describe(
                'The event type a workflow or webhook names, such as `entitlement.created`.',
              ),
            label: z.string().min(1).describe('A short name for the event.'),
            category: z
              .string()
              .min(1)
              .describe('The group the event is listed under, such as `Access` or `Discussion`.'),
            description: z.string().describe('What happened when the event fires.'),
            emailTemplates: z
              .array(z.string())
              .describe(
                'The `sendEmail` templates a workflow on this event can send, the ones whose recipients and values the event provides. A workflow on several triggers can send only the templates every one of them lists. Empty when none.',
              ),
          })
          .strict(),
      )
      .describe('Every event with a public form, grouped by category in catalog order.'),
  })
  .strict();
export type AvailableTriggers = z.infer<typeof availableTriggersSchema>;

export const deliverWebhookInputSchema = z
  .object({
    url: z.string(),
    secretRef: idSchema,
  })
  .strict();
export type DeliverWebhookInput = z.infer<typeof deliverWebhookInputSchema>;

export const webhookUrlSchema = z.string().superRefine((value, ctx) => {
  if (value.length > MAX_WEBHOOK_URL_LENGTH) {
    ctx.addIssue({ code: 'custom', message: 'Webhook URL is too long' });
    return;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    ctx.addIssue({ code: 'custom', message: 'Webhook URL must be an http(s) URL' });
    return;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    ctx.addIssue({ code: 'custom', message: 'Webhook URL must be an http(s) URL' });
    return;
  }
  if (!isPublicHostname(url.hostname)) {
    ctx.addIssue({
      code: 'custom',
      message: 'Webhook URL must be a public address, not localhost or a private network address',
    });
  }
});

export const webhookListItemSchema = z
  .object({
    orgId: idSchema.describe('The organization the webhook belongs to.'),
    id: idSchema.describe('The webhook id. Its deliveries are the automation runs of this id.'),
    url: z.string().describe('The address each subscribed event is POSTed to.'),
    events: z
      .array(automationTriggerSchema)
      .describe('The event types delivered to `url`, such as `entitlement.created`.'),
    description: z.string().nullable().describe('Null when none was given.'),
    enabled: z.boolean().describe('A disabled webhook receives no deliveries.'),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type WebhookListItem = z.infer<typeof webhookListItemSchema>;

export const webhookDetailSchema = webhookListItemSchema;
export type WebhookDetail = z.infer<typeof webhookDetailSchema>;

export const createWebhookInputSchema = z
  .object({
    url: webhookUrlSchema.describe(
      'The http or https address each subscribed event is POSTed to. It must be a public address.',
    ),
    events: z
      .array(automationTriggerSchema)
      .min(1)
      .max(MAX_WEBHOOK_EVENTS)
      .describe('The event types to deliver, from the trigger list. Duplicates are dropped.'),
    description: z.string().max(1000).optional(),
  })
  .strict();
export type CreateWebhookInput = z.infer<typeof createWebhookInputSchema>;

export const updateWebhookInputSchema = createWebhookInputSchema.partial().extend({
  enabled: z.boolean().optional().describe('A disabled webhook receives no deliveries.'),
});
export type UpdateWebhookInput = z.infer<typeof updateWebhookInputSchema>;

const webhookSigningSecretSchema = z
  .string()
  .describe('The signing secret, `whsec_` followed by the base64 key that signs each delivery.');

export const webhookSecretSchema = z
  .object({
    secret: webhookSigningSecretSchema,
  })
  .strict();
export type WebhookSecret = z.infer<typeof webhookSecretSchema>;

export const createdWebhookSchema = webhookDetailSchema
  .extend({ secret: webhookSigningSecretSchema })
  .strict();
export type CreatedWebhook = z.output<typeof createdWebhookSchema>;
