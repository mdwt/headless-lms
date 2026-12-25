import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import type { EngineCallback, EngineCallbackReply } from '@headless-lms/core/types';
import { automationEngineRoutes } from './automation-engine.js';

const PATH = '/api/automation-engine/callbacks';

async function* chunks(...texts: string[]): AsyncIterable<string> {
  yield* texts;
}

const handle = vi.fn(async (_callback: EngineCallback): Promise<EngineCallbackReply> => ({
  status: 200,
  body: chunks(' ', ' ', '{"ok":true}'),
}));

let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify();
  await app.register(async (instance) => {
    await automationEngineRoutes(instance, handle);
  });
});

afterAll(async () => {
  await app.close();
});

describe('POST /api/automation-engine/callbacks', () => {
  it('hands the engine the headers and the raw body, and streams its answer', async () => {
    const payload = '{ "type": "due" }';
    const res = await app.inject({
      method: 'POST',
      url: PATH,
      payload,
      headers: { 'content-type': 'application/json', authorization: 'Bearer secret' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('  {"ok":true}');
    expect(res.headers['content-type']).toContain('application/json');
    const [callback] = handle.mock.calls[0]!;
    expect(callback.rawBody.toString()).toBe(payload);
    expect(callback.headers.authorization).toBe('Bearer secret');
  });

  it("answers with the engine's status", async () => {
    handle.mockResolvedValueOnce({ status: 401, body: chunks('{"error":"unauthorized"}') });
    const res = await app.inject({ method: 'POST', url: PATH });
    expect(res.statusCode).toBe(401);
  });

  it('takes a run of more than one megabyte', async () => {
    const res = await app.inject({
      method: 'POST',
      url: PATH,
      payload: JSON.stringify({ data: 'x'.repeat(2 * 1024 * 1024) }),
      headers: { 'content-type': 'application/json' },
    });
    expect(res.statusCode).toBe(200);
  });
});
