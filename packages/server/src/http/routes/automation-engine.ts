import { Readable } from 'node:stream';
import type { IncomingHttpHeaders } from 'node:http';
import type { FastifyInstance } from 'fastify';
import type { EngineCallback, EngineCallbackReply } from '@headless-lms/core/types';

const BODY_LIMIT_BYTES = 4 * 1024 * 1024;

function singleValued(headers: IncomingHttpHeaders): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [
      name,
      Array.isArray(value) ? value.join(', ') : value,
    ]),
  );
}

export async function automationEngineRoutes(
  app: FastifyInstance,
  handle: (callback: EngineCallback) => Promise<EngineCallbackReply>,
): Promise<void> {
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, body, done) => {
    done(null, body);
  });

  app.post(
    '/api/automation-engine/callbacks',
    { bodyLimit: BODY_LIMIT_BYTES, schema: { hide: true } },
    async (request, reply) => {
      const { status, body } = await handle({
        headers: singleValued(request.headers),
        rawBody: Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0),
      });
      return reply
        .code(status)
        .header('content-type', 'application/json')
        .header('cache-control', 'no-store, no-transform')
        .header('x-accel-buffering', 'no')
        .send(Readable.from(body));
    },
  );
}
