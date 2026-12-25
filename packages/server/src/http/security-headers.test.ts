import { describe, it, expect, afterAll } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { applySecurityHeaders } from './server.js';

let app: FastifyInstance;

describe('API security headers', () => {
  afterAll(async () => {
    await app?.close();
  });

  it('sets nosniff, a strict referrer policy and DENY framing, including on /docs', async () => {
    app = Fastify();
    app.addHook('onRequest', (_request, reply, done) => {
      applySecurityHeaders(reply);
      done();
    });
    await app.register(swagger, { openapi: { info: { title: 'API', version: '1' } } });
    await app.register(swaggerUi, { routePrefix: '/docs' });
    app.get('/health', async () => ({ ok: true }));
    await app.ready();

    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
    expect(health.headers['x-content-type-options']).toBe('nosniff');
    expect(health.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(health.headers['x-frame-options']).toBe('DENY');

    const docs = await app.inject({ method: 'GET', url: '/docs/' });
    expect(docs.statusCode).toBe(200);
    expect(docs.headers['content-type']).toContain('text/html');
    expect(docs.headers['x-content-type-options']).toBe('nosniff');
    expect(docs.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(docs.headers['x-frame-options']).toBe('DENY');
  });
});
