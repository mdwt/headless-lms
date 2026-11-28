import { z } from 'zod';
import { isPublicHostname } from '../../shared/network.js';
import { domainEventSchema, idSchema, jsonRecordSchema, sortSchema } from './shared.js';

export const MAX_AUTOMATION_TRIGGERS = 20;
export const MAX_AUTOMATION_ACTIONS = 20;
export const MAX_WEBHOOK_EVENTS = 100;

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
    name: z.string(),
    description: z.string().optional(),
    triggers: automationTriggersSchema,
    actions: z.array(automationActionSchema).min(1).max(MAX_AUTOMATION_ACTIONS),
    filter: jsonRecordSchema.nullable().optional(),
  })
  .strict();
export type CreateAutomationInput = z.infer<typeof createAutomationInputSchema>;

export const updateAutomationInputSchema = createAutomationInputSchema.partial().extend({
  enabled: z.boolean().optional(),
});
export type UpdateAutomationInput = z.infer<typeof updateAutomationInputSchema>;

export const automationSortSchema = sortSchema([
  'name',
  'createdAt',
  'updatedAt',
  'trigger',
  'steps',
]);
export type AutomationSort = z.infer<typeof automationSortSchema>;

export const automationsQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    search: z.string().optional(),
    sort: automationSortSchema.optional(),
    kind: automationKindSchema.optional(),
    enabled: z.boolean().optional(),
    trigger: z.array(z.string()).optional(),
  })
  .strict();
export type AutomationsQuery = z.infer<typeof automationsQuerySchema>;

export const webhookSortSchema = sortSchema(['url', 'createdAt', 'updatedAt', 'events']);
export type WebhookSort = z.infer<typeof webhookSortSchema>;

export const webhooksQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    search: z.string().optional(),
    sort: webhookSortSchema.optional(),
    enabled: z.boolean().optional(),
    event: z.array(z.string()).optional(),
  })
  .strict();
export type WebhooksQuery = z.infer<typeof webhooksQuerySchema>;

export const automationListSortSchema = sortSchema([
  'name',
  'createdAt',
  'updatedAt',
  'trigger',
  'steps',
  'triggerCount',
]);
export type AutomationListSort = z.infer<typeof automationListSortSchema>;
export type AutomationListQuery = Omit<AutomationsQuery, 'sort'> & { sort?: AutomationListSort };

export const automationRunSortSchema = sortSchema(['startedAt', 'finishedAt', 'status']);
export type AutomationRunSort = z.infer<typeof automationRunSortSchema>;

export const automationRunsQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    status: z.array(z.enum(['running', 'completed', 'failed'])).optional(),
    sort: automationRunSortSchema.optional(),
  })
  .strict();
export type AutomationRunsQuery = z.infer<typeof automationRunsQuerySchema>;

export const automationRunStatusSchema = z.enum(['running', 'completed', 'failed']);
export type AutomationRunStatus = z.infer<typeof automationRunStatusSchema>;

export const automationActionResultSchema = z
  .object({
    index: z.number().int().min(0),
    type: z.string().trim().min(1),
    status: z.enum(['completed', 'failed']),
    error: z.string().optional(),
    recipients: z.array(z.string()).optional(),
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

export const availableActionSchema = z
  .object({
    type: z.string().trim().min(1),
    description: z.string(),
    inputSchema: jsonRecordSchema,
    source: z.string(),
  })
  .strict();
export type AvailableAction = z.infer<typeof availableActionSchema>;
export type AvailableActions = AvailableAction[];

export const availableTriggersSchema = z
  .object({
    triggers: z.array(
      z
        .object({
          type: z.string().trim().min(1),
          label: z.string().min(1),
          category: z.string().min(1),
          description: z.string(),
        })
        .strict(),
    ),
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

export const webhookUrlSchema = z
  .url({ protocol: /^https?$/ })
  .refine((value) => isPublicHostname(new URL(value).hostname), {
    message: 'Webhook URL must be a public address, not localhost or a private network address',
  });

export const webhookSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    url: z.string(),
    events: z.array(automationTriggerSchema),
    description: z.string().nullable(),
    enabled: z.boolean(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type Webhook = z.output<typeof webhookSchema>;

export const createWebhookInputSchema = z
  .object({
    url: webhookUrlSchema,
    events: z.array(automationTriggerSchema).min(1).max(MAX_WEBHOOK_EVENTS),
    description: z.string().optional(),
  })
  .strict();
export type CreateWebhookInput = z.infer<typeof createWebhookInputSchema>;

export const updateWebhookInputSchema = createWebhookInputSchema.partial().extend({
  enabled: z.boolean().optional(),
});
export type UpdateWebhookInput = z.infer<typeof updateWebhookInputSchema>;

export const webhookSecretSchema = z
  .object({
    secret: z.string(),
  })
  .strict();
export type WebhookSecret = z.infer<typeof webhookSecretSchema>;

export const createdWebhookSchema = webhookSchema.extend({ secret: z.string() }).strict();
export type CreatedWebhook = z.output<typeof createdWebhookSchema>;
