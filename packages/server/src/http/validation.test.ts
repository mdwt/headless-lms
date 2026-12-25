import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { errorHandler } from './plugins/error-handler.js';
import { CreateCourse } from './schemas/content.js';
import { nulPath, validatorCompiler } from './validation.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setErrorHandler(errorHandler);
  app.withTypeProvider<ZodTypeProvider>().route({
    method: 'POST',
    url: '/posts/:postId',
    schema: {
      params: z.object({ postId: z.string() }),
      querystring: z.object({ search: z.string().optional() }).strict(),
      body: z.object({ title: z.string(), tags: z.array(z.string()).default([]) }).strict(),
    },
    handler: async (req) => ({ postId: req.params.postId, title: req.body.title }),
  });
  app.withTypeProvider<ZodTypeProvider>().route({
    method: 'POST',
    url: '/courses',
    schema: { body: CreateCourse },
    handler: async (req) => ({ title: req.body.title }),
  });
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

describe('validatorCompiler', () => {
  it('accepts text without a NUL character and validates it with the route schema', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/posts/pst_1?search=glaze',
      payload: { title: 'Kiln day' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ postId: 'pst_1', title: 'Kiln day' });
  });

  it('refuses an unknown field on a write body', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/courses',
      payload: { title: 'Wheel throwing', unexpected: true },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toBe('body: has an unknown field "unexpected"');
  });

  it('still answers the route schema refusal for other invalid input', async () => {
    const res = await app.inject({ method: 'POST', url: '/posts/pst_1', payload: { title: 5 } });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toBe('body.title: must be a string');
  });

  it.each([
    ['a body field', '/posts/pst_1', { title: 'Kiln\u0000day' }, 'body.title'],
    ['an array item', '/posts/pst_1', { title: 'Kiln', tags: ['ok', 'b\u0000d'] }, 'body.tags[1]'],
    ['a query parameter', '/posts/pst_1?search=gl%00aze', { title: 'Kiln' }, 'querystring.search'],
    ['a path parameter', '/posts/pst_%00', { title: 'Kiln' }, 'params.postId'],
  ])('refuses a NUL character in %s with 400 validation', async (_, url, payload, path) => {
    const res = await app.inject({ method: 'POST', url, payload });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error: 'validation',
      message: `${path}: must not contain the NUL character`,
      issues: [{ path, message: 'must not contain the NUL character' }],
    });
  });
});

describe('nulPath', () => {
  it('names the first value or key holding a NUL character', () => {
    expect(nulPath({ a: 'x', b: [{ c: 'y\u0000' }] })).toEqual(['b', 0, 'c']);
    expect(nulPath({ ['k\u0000']: 1 })).toEqual(['k\u0000']);
    expect(nulPath({ a: 'x', b: [1, null, true] })).toBeUndefined();
  });
});
