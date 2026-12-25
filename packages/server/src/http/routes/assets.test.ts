import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { Container } from '../../app/container.js';
import { registerAuth } from '../plugins/auth.js';
import { errorHandler } from '../plugins/error-handler.js';
import { assetsRoutes, CONFIRMS_PER_MINUTE, UPLOAD_REQUESTS_PER_MINUTE } from './assets.js';
import { mcpEndpoints } from '../../app/mcp-endpoints.js';
import { actorWith } from '@headless-lms/core/organizations';
import { uploadTicketSchema } from '@headless-lms/core/schemas';
import { InvalidInputError } from '@headless-lms/core/shared/errors';
import type { AssetsService, PendingUpload } from '@headless-lms/core/assets';
import type { Asset, AssetDetail } from '@headless-lms/core/types';
import { resolvedCaller, resolvesTo } from '../test-caller.js';

const ORG = { id: 'org_1', name: 'Acme', slug: 'acme', externalId: 'org_1' };
const JAMES = actorWith({ id: 'ou_james', orgId: ORG.id });
const NOW = new Date('2026-12-23T12:00:00Z');
const DETAIL: AssetDetail = {
  orgId: ORG.id,
  id: 'ast_1',
  kind: 'video',
  source: 'library',
  filename: 'lesson-1.mp4',
  contentType: 'video/mp4',
  size: 1503238553,
  status: 'pending',
  uploadedBy: JAMES.id,
  contentId: null,
  url: null,
  downloadUrl: null,
  host: 'cloudflare',
  delivery: null,
  durationSeconds: null,
  failureReason: null,
  processingPercent: null,
  createdAt: NOW,
  updatedAt: NOW,
};
const { url: _url, downloadUrl: _downloadUrl, delivery: _delivery, ...REGISTERED } = DETAIL;
const ASSET: Asset = {
  ...REGISTERED,
  key: 'uid_1',
  uploadExpiresAt: NOW,
  checkedAt: null,
};
const UPLOAD = { filename: 'lesson-1.mp4', contentType: 'video/mp4', size: 1503238553 };

const assets = {
  requestUpload: vi.fn<AssetsService['requestUpload']>(),
  confirm: vi.fn<AssetsService['confirm']>(),
};
const queries = { getAsset: vi.fn(async () => DETAIL) };

const container = {
  mcp: mcpEndpoints({
    authBaseURL: 'https://lms.example.com',
    adminAppUrl: 'https://admin.example.com',
  }),
  auth: {
    verify: async () => ({
      user: { id: 'usr_1', email: 'a@b.c' },
      session: { activeOrganizationId: ORG.id },
    }),
  },
  organizations: {
    getByExternalId: async () => ORG,
    getById: async () => ORG,
    getOrgUser: async () => ({ id: JAMES.id, orgId: ORG.id }),
    actorFor: async () => JAMES,
    ...resolvesTo(() =>
      resolvedCaller(ORG, { id: 'usr_1' }, { id: JAMES.id, orgId: ORG.id }, JAMES),
    ),
  },
  identity: { getUserByExternalId: async () => ({ id: 'usr_1' }) },
  requestContext: { set: () => {} },
  assets,
  queries: { assets: queries },
  entitlements: {},
} as unknown as Container;

let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  registerAuth(app, container);
  app.addHook('onRequest', app.requireOrgSession);
  await assetsRoutes(app, container);
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  vi.clearAllMocks();
});

async function register(pending: PendingUpload) {
  assets.requestUpload.mockResolvedValueOnce(pending);
  const res = await app.inject({ method: 'POST', url: '/api/assets', payload: UPLOAD });
  expect(res.statusCode).toBe(201);
  expect(uploadTicketSchema.parse(res.json())).toEqual({ ...pending, asset: DETAIL });
  expect(queries.getAsset).toHaveBeenCalledWith('ast_1', JAMES);
  return res.json();
}

describe('POST /api/assets', () => {
  it('returns the put ticket with method and headers', async () => {
    const ticket = await register({
      asset: ASSET,
      protocol: 'put',
      method: 'PUT',
      uploadUrl: 'https://storage.test/put',
      headers: { 'Content-Type': 'video/mp4' },
      expiresInSeconds: 300,
    });

    expect(ticket).toMatchObject({
      protocol: 'put',
      method: 'PUT',
      headers: { 'Content-Type': 'video/mp4' },
    });
  });

  it('returns the chunked-put ticket with its chunk size', async () => {
    const ticket = await register({
      asset: ASSET,
      protocol: 'chunked-put',
      uploadUrl: 'https://upload.test/upl_1',
      chunkSize: 16777216,
      expiresInSeconds: 21600,
    });

    expect(ticket).toMatchObject({ protocol: 'chunked-put', chunkSize: 16777216 });
  });

  it('returns the tus ticket', async () => {
    const ticket = await register({
      asset: ASSET,
      protocol: 'tus',
      uploadUrl: 'https://upload.test/uid_1',
      create: false,
      headers: {},
      metadata: {},
      chunkSize: 52428800,
      expiresInSeconds: 21600,
    });

    expect(ticket).toMatchObject({ protocol: 'tus', create: false, chunkSize: 52428800 });
  });

  it('answers 400 for a library video without a size', async () => {
    assets.requestUpload.mockRejectedValueOnce(new InvalidInputError('Send the size'));

    const res = await app.inject({
      method: 'POST',
      url: '/api/assets',
      payload: { filename: 'lesson-1.mp4', contentType: 'video/mp4' },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ message: 'Send the size' });
    expect(queries.getAsset).not.toHaveBeenCalled();
  });

  it('passes size and asFile to the command', async () => {
    assets.requestUpload.mockRejectedValueOnce(new InvalidInputError('stop'));

    await app.inject({ method: 'POST', url: '/api/assets', payload: { ...UPLOAD, asFile: true } });

    expect(assets.requestUpload).toHaveBeenCalledWith({ ...UPLOAD, asFile: true }, JAMES);
  });
});

describe('POST /api/assets/:assetId/confirm', () => {
  it('confirm returns a processing asset', async () => {
    assets.confirm.mockResolvedValueOnce({ ...ASSET, status: 'processing' });
    queries.getAsset.mockResolvedValueOnce({ ...DETAIL, status: 'processing' });

    const res = await app.inject({ method: 'POST', url: '/api/assets/ast_1/confirm' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: 'ast_1', status: 'processing' });
    expect(assets.confirm).toHaveBeenCalledWith('ast_1', JAMES);
  });
});

describe('limits per member', () => {
  async function limited() {
    const limitedApp = Fastify();
    limitedApp.setValidatorCompiler(validatorCompiler);
    limitedApp.setSerializerCompiler(serializerCompiler);
    limitedApp.setErrorHandler(errorHandler);
    registerAuth(limitedApp, container);
    limitedApp.addHook('onRequest', limitedApp.requireOrgSession);
    await assetsRoutes(limitedApp, container);
    await limitedApp.ready();
    return limitedApp;
  }

  it(`answers 429 after ${UPLOAD_REQUESTS_PER_MINUTE} upload requests in a minute`, async () => {
    const limitedApp = await limited();
    assets.requestUpload.mockResolvedValue({
      asset: ASSET,
      protocol: 'put',
      method: 'PUT',
      uploadUrl: 'https://storage.test/put',
      headers: {},
      expiresInSeconds: 300,
    });
    for (let sent = 0; sent < UPLOAD_REQUESTS_PER_MINUTE; sent++) {
      const res = await limitedApp.inject({ method: 'POST', url: '/api/assets', payload: UPLOAD });
      expect(res.statusCode).toBe(201);
    }

    const refused = await limitedApp.inject({
      method: 'POST',
      url: '/api/assets',
      payload: UPLOAD,
    });

    expect(refused.statusCode).toBe(429);
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    expect(assets.requestUpload).toHaveBeenCalledTimes(UPLOAD_REQUESTS_PER_MINUTE);
    await limitedApp.close();
  });

  it(`answers 429 after ${CONFIRMS_PER_MINUTE} confirms in a minute`, async () => {
    const limitedApp = await limited();
    assets.confirm.mockResolvedValue(ASSET);
    for (let sent = 0; sent < CONFIRMS_PER_MINUTE; sent++) {
      const res = await limitedApp.inject({ method: 'POST', url: '/api/assets/ast_1/confirm' });
      expect(res.statusCode).toBe(200);
    }

    const refused = await limitedApp.inject({ method: 'POST', url: '/api/assets/ast_1/confirm' });

    expect(refused.statusCode).toBe(429);
    expect(assets.confirm).toHaveBeenCalledTimes(CONFIRMS_PER_MINUTE);
    await limitedApp.close();
  });
});
