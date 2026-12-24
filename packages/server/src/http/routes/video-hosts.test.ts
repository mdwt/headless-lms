import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { AssetsService } from '@headless-lms/core/assets';
import { NotFoundError } from '@headless-lms/core/shared/errors';
import { InvalidVideoNotificationError } from '@headless-lms/core/types';
import type { Container } from '../../app/container.js';
import { mcpEndpoints } from '../../app/mcp-endpoints.js';
import type { ServerConfig } from '../config.js';
import { registerAuth } from '../plugins/auth.js';
import { errorHandler } from '../plugins/error-handler.js';
import { registerOpenApi } from '../plugins/openapi.js';
import { registerRoutes } from '../routes.js';

const PATH = '/api/video-hosts/mux/notifications';
const BODY = '{ "type":  "video.asset.ready",\n\t"data": {"id" :"a1"} }\r\n';
const JSON_TYPE = { 'content-type': 'application/json' };

const videoNotification = vi.fn<AssetsService['videoNotification']>(async () => {});

const anything: unknown = new Proxy(() => anything, { get: () => anything });
const wired: Record<string, unknown> = {
  mcp: mcpEndpoints({
    authBaseURL: 'https://lms.example.com',
    adminAppUrl: 'https://admin.example.com',
  }),
  auth: {
    verify: async () => null,
    clientIp: (headers: Record<string, string | undefined>) => headers['x-forwarded-for'] ?? null,
  },
  assets: { videoNotification },
  platform: undefined,
};
const container = new Proxy(wired, {
  get: (target, key) => (key in target ? target[key as string] : anything),
}) as unknown as Container;

let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  registerOpenApi(app, { publicUrl: 'http://localhost' } as ServerConfig);
  registerAuth(app, container);
  registerRoutes(app, container);
  await app.listen({ port: 0, host: '127.0.0.1' });
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  videoNotification.mockReset();
  videoNotification.mockResolvedValue(undefined);
});

function send(payload: string | Buffer = BODY, headers: Record<string, string> = JSON_TYPE) {
  return app.inject({ method: 'POST', url: PATH, payload, headers });
}

function sendRaw(headers: Record<string, string>, body: Buffer): Promise<number> {
  const { port } = app.server.address() as AddressInfo;
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port, path: PATH, method: 'POST', headers },
      (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode ?? 0));
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

describe('POST /api/video-hosts/:hostId/notifications', () => {
  it('passes the raw body and the headers to the command and answers 204', async () => {
    const res = await send(BODY, { ...JSON_TYPE, 'mux-signature': 't=1,v1=abc' });

    expect(res.statusCode).toBe(204);
    expect(res.body).toBe('');
    expect(videoNotification).toHaveBeenCalledTimes(1);
    const [hostId, request] = videoNotification.mock.calls[0]!;
    expect(hostId).toBe('mux');
    expect(Buffer.isBuffer(request.rawBody)).toBe(true);
    expect(request.rawBody.equals(Buffer.from(BODY))).toBe(true);
    expect(request.headers).toMatchObject({ ...JSON_TYPE, 'mux-signature': 't=1,v1=abc' });
  });

  it('gives the host lower-case header names and the bytes as they were sent', async () => {
    const body = Buffer.from([0x7b, 0x20, 0xff, 0xfe, 0x00, 0x0d, 0x0a, 0xc3, 0x28, 0x7d]);

    const status = await sendRaw(
      {
        'Content-Type': 'application/json; charset=utf-8',
        'Webhook-Signature': 'time=1,sig1=AbC',
        'X-BunnyStream-Signature': 'DeF',
      },
      body,
    );

    expect(status).toBe(204);
    const [, request] = videoNotification.mock.calls[0]!;
    expect(request.headers).toMatchObject({
      'webhook-signature': 'time=1,sig1=AbC',
      'x-bunnystream-signature': 'DeF',
    });
    expect(Object.keys(request.headers)).toEqual(
      Object.keys(request.headers).map((name) => name.toLowerCase()),
    );
    expect(request.rawBody.equals(body)).toBe(true);
  });

  it('takes a body of any content type', async () => {
    expect((await send('hello', { 'content-type': 'text/plain' })).statusCode).toBe(204);
    expect(
      (await send('a=1', { 'content-type': 'application/x-www-form-urlencoded' })).statusCode,
    ).toBe(204);
    expect(await sendRaw({}, Buffer.from('untyped'))).toBe(204);
    expect((await app.inject({ method: 'POST', url: PATH })).statusCode).toBe(204);

    expect(videoNotification.mock.calls.map(([, { rawBody }]) => rawBody.toString())).toEqual([
      'hello',
      'a=1',
      'untyped',
      '',
    ]);
  });

  it('answers 404 for a host that is not wired', async () => {
    videoNotification.mockRejectedValue(new NotFoundError('Video host', 'mux'));

    const res = await send();

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ message: 'Video host not found' });
  });

  it('answers 401 for a bad signature', async () => {
    videoNotification.mockRejectedValue(new InvalidVideoNotificationError('signature'));

    expect((await send()).statusCode).toBe(401);
  });

  it('answers 400 for a body the host cannot read', async () => {
    videoNotification.mockRejectedValue(new InvalidVideoNotificationError('malformed'));

    expect((await send()).statusCode).toBe(400);
  });

  it('answers 502 for any other error', async () => {
    videoNotification.mockRejectedValue(new Error('provider down'));

    const res = await send();

    expect(res.statusCode).toBe(502);
    expect(res.body).not.toContain('provider down');
  });

  it('refuses a body over 256 KiB', async () => {
    expect((await send(Buffer.alloc(262145, 'x'))).statusCode).toBe(413);
    expect(videoNotification).not.toHaveBeenCalled();

    expect((await send(Buffer.alloc(262144, 'x'))).statusCode).toBe(204);
  });

  it('needs no session', async () => {
    const guarded = await app.inject({ method: 'GET', url: '/api/assets' });
    expect(guarded.statusCode).toBe(401);

    expect((await send()).statusCode).toBe(204);
  });

  it('limits an address to 300 a minute', async () => {
    const from = (address: string) => send('{}', { ...JSON_TYPE, 'x-forwarded-for': address });
    for (let sent = 0; sent < 300; sent += 1) {
      expect((await from('203.0.113.7')).statusCode).toBe(204);
    }

    const refused = await from('203.0.113.7');

    expect(refused.statusCode).toBe(429);
    expect(refused.headers['retry-after']).toBeDefined();
    expect(videoNotification).toHaveBeenCalledTimes(300);
    expect((await from('203.0.113.8')).statusCode).toBe(204);
  });

  it('refuses an address over its limit before its body arrives', async () => {
    const address = { 'x-forwarded-for': '203.0.113.9' };
    for (let sent = 0; sent < 300; sent += 1) {
      await send('{}', { ...JSON_TYPE, ...address });
    }

    const { port } = app.server.address() as AddressInfo;
    const status = await new Promise<number | string>((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          path: PATH,
          method: 'POST',
          headers: { ...JSON_TYPE, ...address, 'content-length': '262144' },
        },
        (res) => {
          resolve(res.statusCode ?? 0);
          req.destroy();
        },
      );
      req.on('error', reject);
      req.setTimeout(1000, () => {
        resolve('waits for the body');
        req.destroy();
      });
      req.flushHeaders();
    });

    expect(status).toBe(429);
  });

  it('is not in the OpenAPI document', () => {
    const { paths } = app.swagger() as { paths: Record<string, unknown> };

    expect(Object.keys(paths)).toContain('/api/assets/{assetId}/confirm');
    expect(Object.keys(paths).filter((path) => path.startsWith('/api/video-hosts'))).toEqual([]);
  });

  it('leaves the bodies of other routes to their own parsers', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in',
      payload: '{ not json',
      headers: JSON_TYPE,
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'invalid_body' });
  });
});
