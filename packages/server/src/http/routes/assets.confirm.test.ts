import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { AssetsServiceImpl } from '@headless-lms/core/assets';
import type { AssetsRepository } from '@headless-lms/core/assets';
import { actorWith } from '@headless-lms/core/organizations';
import type { Asset, AssetDetail, ObjectStorage, VideoHost } from '@headless-lms/core/types';
import type { Container } from '../../app/container.js';
import { mcpEndpoints } from '../../app/mcp-endpoints.js';
import { registerAuth } from '../plugins/auth.js';
import { errorHandler } from '../plugins/error-handler.js';
import { resolvedCaller, resolvesTo } from '../test-caller.js';
import { assetsRoutes } from './assets.js';

const ORG = { id: 'org_1', name: 'Acme', slug: 'acme', externalId: 'org_1' };
const SARAH = actorWith({ id: 'ou_sarah', orgId: ORG.id, org: ['media:read'] });
const NOW = new Date('2026-12-23T12:00:00Z');

const row: Asset = {
  orgId: ORG.id,
  id: 'ast_1',
  key: 'uid_1',
  kind: 'video',
  source: 'library',
  filename: 'lesson-1.mp4',
  contentType: 'video/mp4',
  size: 1503238553,
  status: 'pending',
  uploadedBy: SARAH.id,
  contentId: null,
  host: 'storage',
  durationSeconds: null,
  failureReason: null,
  processingPercent: null,
  uploadExpiresAt: null,
  checkedAt: null,
  createdAt: NOW,
  updatedAt: NOW,
};
let stored: Asset = row;

const uploaded = vi.fn<VideoHost['uploaded']>();
const host = (id: string) => ({ id, uploaded }) as unknown as VideoHost;
const repo = {
  findById: async () => stored,
  markChecked: async () => {},
} as unknown as AssetsRepository;

const assets = new AssetsServiceImpl({
  storage: {} as ObjectStorage,
  hosts: [host('storage'), host('cloudflare')],
  activeHost: 'cloudflare',
  repo,
  uow: { run: (fn) => fn({ assets: repo, outbox: { append: async () => {} } }) },
  content: () => ({ contentTypeOf: async () => null }),
  usage: () => [],
  uses: () => ({ assetUses: async () => [] }),
  scheduler: { at: async () => {} },
  memberImageMaxBytes: 1000,
  memberFileMaxBytes: 4000,
});

async function getAsset(): Promise<AssetDetail> {
  const { key: _key, uploadExpiresAt: _expires, checkedAt: _checked, ...shown } = stored;
  return { ...shown, url: null, downloadUrl: null, delivery: null };
}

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
    getOrgUser: async () => ({ id: SARAH.id, orgId: ORG.id }),
    actorFor: async () => SARAH,
    ...resolvesTo(() =>
      resolvedCaller(ORG, { id: 'usr_1' }, { id: SARAH.id, orgId: ORG.id }, SARAH),
    ),
  },
  identity: { getUserByExternalId: async () => ({ id: 'usr_1' }) },
  requestContext: { set: () => {} },
  assets,
  queries: { assets: { getAsset } },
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
  uploaded.mockReset();
  uploaded.mockRejectedValue(new Error('connection refused'));
});

const confirm = () => app.inject({ method: 'POST', url: '/api/assets/ast_1/confirm' });

describe('POST /api/assets/:assetId/confirm when the host does not answer', () => {
  it('answers 500 for a video on the storage host', async () => {
    stored = row;

    const res = await confirm();

    expect(uploaded).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toBe(500);
    expect(res.json()).toMatchObject({ error: 'internal_error' });
  });

  it('answers 200 with the video unchanged for a streaming host', async () => {
    stored = { ...row, host: 'cloudflare' };

    const res = await confirm();

    expect(uploaded).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: 'ast_1', status: 'pending', host: 'cloudflare' });
  });
});
