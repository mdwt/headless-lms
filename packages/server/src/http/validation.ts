import type { FastifySchemaCompiler } from 'fastify';
import { validatorCompiler as zodValidatorCompiler } from 'fastify-type-provider-zod';
import { z } from 'zod';

const NUL = '\u0000';

type Path = (string | number)[];

export function nulPath(value: unknown, path: Path = []): Path | undefined {
  if (typeof value === 'string') {
    return value.includes(NUL) ? path : undefined;
  }
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      const found = nulPath(item, [...path, index]);
      if (found) {
        return found;
      }
    }
    return undefined;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      const found = key.includes(NUL) ? [...path, key] : nulPath(item, [...path, key]);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
}

function refuseNul(path: Path) {
  return z.unknown().superRefine((_, ctx) => {
    ctx.addIssue({ code: 'custom', path, message: 'must not contain the NUL character' });
  });
}

type ZodCompiler = typeof zodValidatorCompiler;
type ZodSchema = ZodCompiler extends FastifySchemaCompiler<infer S> ? S : never;

export const validatorCompiler: FastifySchemaCompiler<ZodSchema> = (route) => {
  const validate = zodValidatorCompiler(route);
  return (data) => {
    const path = nulPath(data);
    return path
      ? zodValidatorCompiler({ ...route, schema: refuseNul(path) })(data)
      : validate(data);
  };
};
