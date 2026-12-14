import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { serializerCompiler } from 'fastify-type-provider-zod';
import type { Container } from '../app/container.js';
import type { ServerConfig } from './config.js';
import { registerCors } from './plugins/cors.js';
import { registerOpenApi } from './plugins/openapi.js';
import { registerAuth } from './plugins/auth.js';
import { registerWellKnown } from './well-known.js';
import { errorHandler, frameworkErrorHandler, notFoundHandler } from './plugins/error-handler.js';
import { registerRoutes } from './routes.js';
import { registerMcp } from './mcp/route.js';
import { trackEventStreams } from './sse.js';
import { validatorCompiler } from './validation.js';

const STREAMS_CLOSE_MS = 2000;

export function applySecurityHeaders(reply: {
  header: (name: string, value: string) => unknown;
}): void {
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  reply.header('X-Frame-Options', 'DENY');
}

export async function buildServer(
  config: ServerConfig,
  container: Container,
): Promise<FastifyInstance> {
  // One log stream for the whole process: HTTP shares the container's pino root.
  // Widened to FastifyBaseLogger so the instance keeps the default logger
  // generic (a concrete pino type would ripple through every plugin signature).
  const app = Fastify({
    loggerInstance: container.loggerInstance as FastifyBaseLogger,
    // Fastify's own request/response pair per call — noisy in a dev console,
    // useful as an access log in production. Our own logs are unaffected.
    disableRequestLogging: config.requestLogging === false,
    // Adopt the caller's correlation id when it sends one, so one id joins
    // the client's log line to this process's.
    requestIdHeader: 'x-request-id',
    frameworkErrors: frameworkErrorHandler,
  });

  // Enter the request-scoped log context: every line logged inside this
  // request's async scope carries its reqId (and orgId once resolveScope runs),
  // wherever it is emitted. The id is echoed on the response so callers can
  // quote it when reporting a failure.
  app.addHook('onRequest', (request, reply, done) => {
    reply.header('x-request-id', request.id);
    applySecurityHeaders(reply);
    container.requestContext.run({ reqId: request.id }, done);
  });

  // Validate + serialize request/response bodies from the shared Zod contract.
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler(notFoundHandler);

  registerCors(app, config);
  registerOpenApi(app, config);
  registerAuth(app, container);
  if (container.mcp.oauthEnabled) {
    registerWellKnown(app, container);
  }

  registerRoutes(app, container);
  registerMcp(app, container);

  // Open chat streams, and stream requests still on their way to the hub, get
  // their closing frame before Fastify drops every connection.
  const eventStreams = trackEventStreams(app);
  app.addHook('preClose', async () => {
    const deadline = Date.now() + STREAMS_CLOSE_MS;
    await container.chatHub?.close();
    await eventStreams.settled(Math.max(0, deadline - Date.now()));
  });

  // Drain + stop the outbox relay, the automation engine and then PubSub on
  // shutdown, so events still in flight are forwarded. Harmless when none was
  // started (gen-openapi boots this app with ready() + close() only).
  app.addHook('onClose', async () => {
    await container.outboxRelay.stop();
    await container.automationEngine.stop();
    await container.pubsub?.stop();
  });

  return app;
}
