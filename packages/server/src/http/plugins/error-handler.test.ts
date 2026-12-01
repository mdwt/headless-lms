import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { errorHandler, frameworkErrorHandler } from './error-handler.js';

let app: FastifyInstance;
const logged: { msg: string; status?: number; error?: string }[] = [];

beforeAll(async () => {
  app = Fastify({
    logger: {
      level: 'info',
      stream: { write: (line: string) => void logged.push(JSON.parse(line)) },
    },
    requestIdHeader: 'x-request-id',
    frameworkErrors: frameworkErrorHandler,
  });
  app.setErrorHandler(errorHandler);
  app.get('/api/things/:thingId', async (req) => req.params);
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

describe('frameworkErrorHandler', () => {
  it('answers a path parameter over the length limit with 400 in the error shape, and logs it', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/things/${'a'.repeat(300)}`,
      headers: { 'x-request-id': 'req-long' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error: 'invalid_url',
      message: 'A path parameter is longer than 100 characters',
    });
    expect(res.headers['x-request-id']).toBe('req-long');
    expect(logged.some((line) => line.msg.endsWith('refused') && line.status === 400)).toBe(true);
  });

  it('answers a URL that cannot be decoded with 400 in the error shape', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/things/%E0%A4%A' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid_url', message: 'The request URL is not valid' });
    expect(res.headers['x-request-id']).toBeDefined();
  });
});
