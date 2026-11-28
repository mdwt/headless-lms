import { z } from 'zod';
import { emailSchema, idSchema } from './shared.js';

export const personSchema = z
  .object({
    id: idSchema,
    firstName: z.string().nullable(),
    lastName: z.string().nullable(),
    email: emailSchema.nullable(),
    image: z.string().nullable(),
  })
  .strict();
export type Person = z.infer<typeof personSchema>;
