import { z } from 'zod';
import type { StandardSchemaWithJSON } from '@modelcontextprotocol/server';

function jsonSchemaOf(schema: z.ZodType, io: 'input' | 'output'): Record<string, unknown> {
  return z.toJSONSchema(schema, {
    io,
    target: 'draft-2020-12',
    unrepresentable: 'any',
    override: (ctx) => {
      if (ctx.zodSchema._zod.def.type === 'date') {
        ctx.jsonSchema.type = 'string';
        ctx.jsonSchema.format = 'date-time';
      }
    },
  }) as Record<string, unknown>;
}

function declared(json: Record<string, unknown>): StandardSchemaWithJSON<unknown, unknown> {
  return {
    '~standard': {
      version: 1,
      vendor: 'zod',
      validate: (value: unknown) => ({ value }),
      jsonSchema: { input: () => json, output: () => json },
    },
  } as StandardSchemaWithJSON<unknown, unknown>;
}

export function toolInputSchema(schema: z.ZodObject): StandardSchemaWithJSON<unknown, unknown> {
  return declared(jsonSchemaOf(schema, 'input'));
}

export function toolOutputSchema(schema: z.ZodType): StandardSchemaWithJSON<unknown, unknown> {
  return declared(jsonSchemaOf(schema, 'output'));
}
