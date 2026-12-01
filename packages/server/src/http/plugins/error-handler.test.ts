import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  NotFoundError,
  ConflictError,
  InvalidInputError,
  UnavailableError,
} from '@headless-lms/core/shared/errors';
import { InviteError, OrganizationRuleError } from '@headless-lms/core/organizations';
import {
  ActionInvocationError,
  AlreadyConnectedError,
  InvalidConfigError,
  UnknownIntegrationError,
} from '@headless-lms/core/integrations';
import { AutomationKindMismatchError, ReservedActionError } from '@headless-lms/core/automations';
import { validatorCompiler, type ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { errorHandler, frameworkErrorHandler, notFoundHandler } from './error-handler.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler(notFoundHandler);
  app.withTypeProvider<ZodTypeProvider>().route({
    method: 'POST',
    url: '/validated',
    schema: {
      body: z.object({ topics: z.array(z.object({ name: z.string().min(1) })) }).strict(),
    },
    handler: async () => ({ ok: true }),
  });
  const throwers: Record<string, () => never> = {
    'not-found': () => {
      throw new NotFoundError('Course', 'c1');
    },
    'org-rule': () => {
      throw new OrganizationRuleError('cannot demote the last owner');
    },
    'invalid-invite': () => {
      throw new InviteError('invalid invite');
    },
    'already-connected': () => {
      throw new AlreadyConnectedError('slack');
    },
    'unknown-integration': () => {
      throw new UnknownIntegrationError('nope');
    },
    'invalid-config': () => {
      throw new InvalidConfigError('slack', ['channel is required']);
    },
    'invalid-input': () => {
      throw new InvalidInputError('This image is too large');
    },
    'action-failed': () => {
      throw new ActionInvocationError('slack', 'postMessage', new Error('token xoxb-123 revoked'));
    },
    conflict: () => {
      throw new ConflictError('A student with this email already exists');
    },
    'reserved-action': () => {
      throw new ReservedActionError('deliverWebhook');
    },
    'kind-mismatch': () => {
      throw new AutomationKindMismatchError('atm_1', 'webhook');
    },
    unavailable: () => {
      throw new UnavailableError('The post could not be scheduled; try again');
    },
    unhandled: () => {
      throw new Error('boom');
    },
  };
  for (const [path, thrower] of Object.entries(throwers)) {
    app.get(`/${path}`, thrower);
  }
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

describe('central error handler', () => {
  it('maps ReservedActionError to 400 reserved_action', async () => {
    const res = await app.inject({ method: 'GET', url: '/reserved-action' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error: 'reserved_action',
      message: 'action "deliverWebhook" is reserved to webhooks',
    });
  });

  it('maps AutomationKindMismatchError to 409 kind_mismatch', async () => {
    const res = await app.inject({ method: 'GET', url: '/kind-mismatch' });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error: 'kind_mismatch',
      message: 'automation "atm_1" is a webhook and can\'t be changed through this operation',
    });
  });

  it('maps UnavailableError to 503 unavailable', async () => {
    const res = await app.inject({ method: 'GET', url: '/unavailable' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      error: 'unavailable',
      message: 'The post could not be scheduled; try again',
    });
  });

  it('maps NotFoundError to 404 not_found', async () => {
    const res = await app.inject({ method: 'GET', url: '/not-found' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'not_found', message: 'Course not found' });
  });

  it('maps ConflictError to 409 conflict', async () => {
    const res = await app.inject({ method: 'GET', url: '/conflict' });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error: 'conflict',
      message: 'A student with this email already exists',
    });
  });

  it('maps InvalidInputError to 400 invalid_input', async () => {
    const res = await app.inject({ method: 'GET', url: '/invalid-input' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid_input', message: 'This image is too large' });
  });

  it('maps ActionInvocationError to 502 without the integration message', async () => {
    const res = await app.inject({ method: 'GET', url: '/action-failed' });
    expect(res.statusCode).toBe(502);
    expect(res.json()).toEqual({
      error: 'action_failed',
      message: 'The integration did not respond as expected',
    });
  });

  it('maps OrganizationRuleError to 409 conflict', async () => {
    const res = await app.inject({ method: 'GET', url: '/org-rule' });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'conflict', message: 'cannot demote the last owner' });
  });

  it('maps InviteError to 400 invalid_invite', async () => {
    const res = await app.inject({ method: 'GET', url: '/invalid-invite' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid_invite', message: 'invalid invite' });
  });

  it('maps AlreadyConnectedError to 409 already_connected', async () => {
    const res = await app.inject({ method: 'GET', url: '/already-connected' });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'already_connected' });
  });

  it('maps UnknownIntegrationError to 400 unknown_integration', async () => {
    const res = await app.inject({ method: 'GET', url: '/unknown-integration' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'unknown_integration' });
  });

  it('maps InvalidConfigError to 400 invalid_config', async () => {
    const res = await app.inject({ method: 'GET', url: '/invalid-config' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'invalid_config' });
  });

  it('returns 500 internal_error with the request id and no system message for unhandled errors', async () => {
    const res = await app.inject({ method: 'GET', url: '/unhandled' });
    expect(res.statusCode).toBe(500);
    const body = res.json();
    expect(body.error).toBe('internal_error');
    expect(body.requestId).toBeTypeOf('string');
    expect(body.message).not.toContain('boom');
  });

  it('turns a validation failure into 400 validation with the path of each issue', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/validated',
      payload: { topics: [{ name: 'Wins' }, { name: '' }], extra: 1 },
    });
    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.error).toBe('validation');
    expect(body.issues.map((issue: { path: string }) => issue.path).sort()).toEqual(
      ['body', 'body.topics[1].name'].sort(),
    );
    expect(body.message).toMatch(/^body/);
  });

  it('turns an unparseable body into 400 invalid_body', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/validated',
      headers: { 'content-type': 'application/json' },
      payload: '{not json',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error: 'invalid_body',
      message: 'The request body must be valid JSON',
    });
  });

  it('answers an unknown route with 404 not_found', async () => {
    const res = await app.inject({ method: 'GET', url: '/nowhere' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'not_found', message: 'No route for GET /nowhere' });
  });
});

describe('framework URL errors', () => {
  const lines: Record<string, unknown>[] = [];
  let framed: FastifyInstance;

  beforeAll(async () => {
    framed = Fastify({
      logger: {
        level: 'info',
        stream: { write: (line: string) => void lines.push(JSON.parse(line)) },
      },
      requestIdHeader: 'x-request-id',
      frameworkErrors: frameworkErrorHandler,
    });
    framed.setErrorHandler(errorHandler);
    framed.get('/items/:itemId', async () => ({ ok: true }));
    await framed.ready();
  });

  afterAll(async () => {
    await framed.close();
  });

  it.each([
    [
      'a malformed percent-encoding',
      '/items/%E0%A4%A',
      'The URL has a malformed percent-encoded character',
    ],
    [
      'a path parameter over 100 characters',
      `/items/${'a'.repeat(101)}`,
      'A path parameter is longer than 100 characters',
    ],
  ])('answers %s with 400 invalid_url, the request id and a log line', async (_, url, message) => {
    lines.length = 0;
    const res = await framed.inject({ method: 'GET', url, headers: { 'x-request-id': 'req-url' } });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid_url', message });
    expect(res.headers['x-request-id']).toBe('req-url');
    expect(lines).toContainEqual(
      expect.objectContaining({
        reqId: 'req-url',
        status: 400,
        error: 'invalid_url',
        message,
        msg: 'GET unmatched route refused',
      }),
    );
  });
});
