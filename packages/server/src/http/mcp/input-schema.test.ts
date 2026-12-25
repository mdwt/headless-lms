import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { queryBoolean } from '../schemas/shared.js';
import { toolInputSchema, toolOutputSchema } from './input-schema.js';

describe('toolInputSchema', () => {
  it('describes dates as date-time strings', () => {
    const schema = toolInputSchema(z.object({ at: z.coerce.date().nullable(), name: z.string() }));
    const json = schema['~standard'].jsonSchema.input({ target: 'draft-2020-12' }) as {
      type: string;
      properties: Record<string, unknown>;
    };
    expect(json.type).toBe('object');
    expect(json.properties.name).toEqual({ type: 'string' });
    expect(JSON.stringify(json.properties.at)).toContain('"format":"date-time"');
  });

  it('leaves validation to the runner, so input is parsed exactly once', async () => {
    const schema = toolInputSchema(z.object({ reported: z.stringbool() }));
    expect(await schema['~standard'].validate({ reported: 'true' })).toEqual({
      value: { reported: 'true' },
    });
  });

  it('describes a boolean filter as a boolean, and takes it as JSON or as query text', () => {
    const input = z.object({ reported: queryBoolean().optional() });
    const json = toolInputSchema(input)['~standard'].jsonSchema.input({
      target: 'draft-2020-12',
    }) as { properties: Record<string, unknown> };
    expect(json.properties.reported).toEqual({ type: 'boolean' });
    expect(input.parse({ reported: true })).toEqual({ reported: true });
    expect(input.parse({ reported: 'false' })).toEqual({ reported: false });
    expect(input.parse({})).toEqual({});
    expect(input.safeParse({ reported: 'maybe' }).success).toBe(false);
  });

  it('describes the output a tool returns, with dates as date-time strings', () => {
    const schema = toolOutputSchema(z.object({ id: z.string(), at: z.date().nullable() }));
    const json = schema['~standard'].jsonSchema.output({ target: 'draft-2020-12' }) as {
      type: string;
      required: string[];
      properties: Record<string, unknown>;
    };
    expect(json.type).toBe('object');
    expect(json.required).toEqual(['id', 'at']);
    expect(JSON.stringify(json.properties.at)).toContain('"format":"date-time"');
  });
});
