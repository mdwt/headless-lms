// Integrations resource schemas. A Connection is an org's link to one external
// service (Stripe, Slack, …). Secrets are WRITE-ONLY: accepted on
// connect/reconnect, stored encrypted server-side, and never appear in any
// response — responses carry configuration and state only.
import { z } from 'zod';
import {
  connectionDetailSchema,
  connectionListItemSchema,
  jsonRecordSchema,
} from '@headless-lms/core/schemas';

export const IntegrationActionInfo = z.object({
  id: z.string().describe('The action id within the integration, such as `postToChannel`.'),
  description: z.string().describe('One line on what invoking the action does.'),
  inputSchema: z
    .record(z.string(), z.unknown())
    .describe('Free-form: the JSON Schema of the input the action takes.'),
  outputSchema: z
    .record(z.string(), z.unknown())
    .describe('Free-form: the JSON Schema of the output the action resolves with.'),
});
export type IntegrationActionInfo = z.infer<typeof IntegrationActionInfo>;

export const AvailableIntegration = z.object({
  id: z.string().describe('The integration id, such as `slack`.'),
  configSchema: z
    .record(z.string(), z.unknown())
    .describe('Free-form: the JSON Schema of the configuration a connection takes.'),
  secretsSchema: z
    .record(z.string(), z.unknown())
    .describe(
      'Free-form: the JSON Schema of the secrets a connection needs, for rendering a form. Secrets are not checked against it.',
    ),
  actions: z
    .array(IntegrationActionInfo)
    .describe('The actions a connection to the integration can be invoked with. May be empty.'),
});
export type AvailableIntegration = z.infer<typeof AvailableIntegration>;

export const AvailableIntegrationsList = z.array(AvailableIntegration);
export type AvailableIntegrationsList = z.infer<typeof AvailableIntegrationsList>;

export const ConnectionListItem = connectionListItemSchema;
export type ConnectionListItem = z.infer<typeof ConnectionListItem>;

export const ConnectionDetail = connectionDetailSchema;
export type ConnectionDetail = z.infer<typeof ConnectionDetail>;

export const ConnectionsList = z.array(ConnectionListItem);
export type ConnectionsList = z.infer<typeof ConnectionsList>;

export const ConnectionIdParam = z.object({
  integrationId: z.string().describe('The id of the connection.'),
});
export type ConnectionIdParam = z.infer<typeof ConnectionIdParam>;

export const ConnectRequest = z
  .object({
    integrationId: z
      .string()
      .min(1)
      .describe('The `id` of one of the available integrations, such as `slack`.'),
    secrets: jsonRecordSchema.describe(
      'Free-form JSON: the secrets of the connection, such as API keys and tokens, in the shape the secrets schema of the integration declares. Stored encrypted and never returned.',
    ),
    config: jsonRecordSchema
      .optional()
      .describe(
        'Free-form JSON: the configuration, in the shape the config schema of the integration declares. Empty when absent.',
      ),
  })
  .strict();
export type ConnectRequest = z.infer<typeof ConnectRequest>;

export const ReconnectRequest = z
  .object({
    secrets: jsonRecordSchema.describe(
      'Free-form JSON: the new secrets, in the shape the secrets schema of the integration declares. They replace the stored ones as a whole.',
    ),
  })
  .strict();
export type ReconnectRequest = z.infer<typeof ReconnectRequest>;

export const ConfigureRequest = z
  .object({
    config: jsonRecordSchema
      .optional()
      .describe(
        'Free-form JSON: the new configuration, in the shape the config schema of the integration declares. It replaces the stored one as a whole.',
      ),
    active: z.boolean().optional().describe('An inactive connection runs no action.'),
  })
  .strict();
export type ConfigureRequest = z.infer<typeof ConfigureRequest>;

export const ConnectionActionParams = z.object({
  integrationId: z.string().describe('The id of the connection.'),
  actionId: z.string().describe('The id of one of the actions the connected integration declares.'),
});
export type ConnectionActionParams = z.infer<typeof ConnectionActionParams>;

export const InvokeActionRequest = z
  .object({
    input: jsonRecordSchema
      .optional()
      .describe(
        'Free-form JSON: the input of the action, in the shape its input schema declares. Empty when absent.',
      ),
  })
  .strict();
export type InvokeActionRequest = z.infer<typeof InvokeActionRequest>;

export const ActionInvocationResult = z.object({
  output: z
    .unknown()
    .describe(
      'Free-form: whatever the action resolved with, in the shape its output schema declares.',
    ),
});
export type ActionInvocationResult = z.infer<typeof ActionInvocationResult>;
