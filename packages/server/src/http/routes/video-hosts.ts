import type { IncomingHttpHeaders } from 'node:http';
import type { FastifyInstance } from 'fastify';
import { NotFoundError } from '@headless-lms/core/shared/errors';
import { describeError } from '@headless-lms/core/shared/logger';
import { InvalidVideoNotificationError } from '@headless-lms/core/types';
import type { Container } from '../../app/container.js';
import { fixedWindowLimit, limitByClientIp } from '../rate-limit.js';

const BODY_LIMIT_BYTES = 262144;

const INVALID = {
  signature: {
    status: 401,
    error: 'invalid_signature',
    message: 'The notification is not signed as this video host signs',
  },
  malformed: {
    status: 400,
    error: 'invalid_body',
    message: 'The notification cannot be read',
  },
};

function lowerCased(headers: IncomingHttpHeaders): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [
      name.toLowerCase(),
      Array.isArray(value) ? value.join(', ') : value,
    ]),
  );
}

export async function videoHostRoutes(app: FastifyInstance, container: Container): Promise<void> {
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, body, done) => {
    done(null, body);
  });

  app.post<{ Params: { hostId: string } }>(
    '/api/video-hosts/:hostId/notifications',
    {
      bodyLimit: BODY_LIMIT_BYTES,
      schema: { hide: true },
      preHandler: limitByClientIp(container, fixedWindowLimit({ windowSeconds: 60, max: 300 })),
    },
    async (request, reply) => {
      const { hostId } = request.params;
      try {
        await container.assets.videoNotification(hostId, {
          headers: lowerCased(request.headers),
          rawBody: Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0),
        });
      } catch (err) {
        if (err instanceof NotFoundError) {
          throw err;
        }
        if (err instanceof InvalidVideoNotificationError) {
          const { status, error, message } = INVALID[err.reason];
          request.log.info({ hostId, reason: err.reason }, 'video notification refused');
          return reply.code(status).send({ error, message });
        }
        request.log.error({ hostId, error: describeError(err) }, 'video notification failed');
        return reply
          .code(502)
          .send({ error: 'video_host_failed', message: 'The video could not be refreshed' });
      }
      return reply.code(204).send();
    },
  );
}
