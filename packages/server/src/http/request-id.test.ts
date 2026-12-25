import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import { requestIdFrom } from './request-id.js';

describe('requestIdFrom', () => {
  it('keeps a valid inbound id and replaces anything else with a random id', () => {
    expect(requestIdFrom('req-abc_12')).toBe('req-abc_12');
    expect(requestIdFrom(['trace.1', 'ignored'])).toBe('trace.1');
    const generated = requestIdFrom('bad id\ninjected');
    expect(generated).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(generated).not.toBe(requestIdFrom(undefined));
    expect(requestIdFrom('x'.repeat(129))).not.toBe('x'.repeat(129));
  });

  it('echoes the id Fastify adopts for the request', async () => {
    const app = Fastify({
      genReqId: (req) => requestIdFrom(req.headers['x-request-id']),
    });
    app.addHook('onRequest', (request, reply, done) => {
      reply.header('x-request-id', request.id);
      done();
    });
    app.get('/health', async () => ({ ok: true }));
    await app.ready();

    const kept = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-request-id': 'caller-1' },
    });
    expect(kept.headers['x-request-id']).toBe('caller-1');

    const replaced = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-request-id': 'has a space' },
    });
    expect(replaced.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    await app.close();
  });
});
