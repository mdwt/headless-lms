import { z } from 'zod';
import { idSchema, jsonRecordSchema } from './shared.js';

export const validationSchema = z.union([
  z.object({ ok: z.literal(true) }).strict(),
  z.object({ ok: z.literal(false), errors: z.array(z.string()) }).strict(),
]);
export type Validation = z.infer<typeof validationSchema>;

export const connectionSchema = z
  .object({
    orgId: idSchema,
    id: idSchema,
    integrationId: idSchema,
    config: jsonRecordSchema,
    active: z.boolean(),
    credentialRef: idSchema,
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type Connection = z.output<typeof connectionSchema>;
export type ConnectionInput = z.input<typeof connectionSchema>;

export const connectionListItemSchema = z
  .object({
    orgId: idSchema.describe('The organization the connection belongs to.'),
    id: idSchema,
    integrationId: idSchema.describe(
      'The integration this connects, such as `slack`: the `id` of one of the available integrations. An organization has at most one connection per integration.',
    ),
    config: jsonRecordSchema.describe(
      'Free-form JSON: the configuration of the connection, in the shape the config schema of its integration declares. It holds no secret.',
    ),
    active: z.boolean().describe('An inactive connection runs no action.'),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date().describe('When the configuration or the secrets last changed.'),
  })
  .strict();
export type ConnectionListItem = z.infer<typeof connectionListItemSchema>;

export const connectionDetailSchema = connectionListItemSchema;
export type ConnectionDetail = z.infer<typeof connectionDetailSchema>;

export const connectInputSchema = z
  .object({
    integrationId: idSchema,
    secrets: jsonRecordSchema,
    config: jsonRecordSchema.optional(),
  })
  .strict();
export type ConnectInput = z.output<typeof connectInputSchema>;

export const configureInputSchema = z
  .object({
    config: jsonRecordSchema.optional(),
    active: z.boolean().optional(),
  })
  .strict();
export type ConfigureInput = z.output<typeof configureInputSchema>;
