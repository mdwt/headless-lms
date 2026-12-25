import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { Container } from '../../app/container.js';
import { registerAuth } from '../plugins/auth.js';
import { errorHandler } from '../plugins/error-handler.js';
import { downloadsRoutes } from './downloads.js';
import { mcpEndpoints } from '../../app/mcp-endpoints.js';
import { actorWith } from '@headless-lms/core/organizations';
import { ConflictError } from '@headless-lms/core/shared/errors';
import { resolvedCaller, resolvesTo } from '../test-caller.js';

const ORG = { id: 'org_1', name: 'Acme', slug: 'acme', externalId: 'org_1' };
const JAMES = actorWith({ id: 'ou_james', orgId: ORG.id });

const content = { addDownloadAsset: vi.fn(async () => undefined) };
const queries = { getDownload: vi.fn() };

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
  content,
  queries: { content: queries },
  entitlements: {},
} as unknown as Container;

let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  registerAuth(app, container);
  await downloadsRoutes(app, container);
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /api/downloads/:downloadId/assets', () => {
  it('answers 409 when the file is a video that cannot be saved', async () => {
    content.addDownloadAsset.mockRejectedValueOnce(
      new ConflictError('A download cannot use a video that has no file to save.'),
    );

    const res = await app.inject({
      method: 'POST',
      url: '/api/downloads/dwn_1/assets',
      payload: { assetId: 'ast_1' },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      message: 'A download cannot use a video that has no file to save.',
    });
    expect(content.addDownloadAsset).toHaveBeenCalledWith('dwn_1', { assetId: 'ast_1' }, JAMES);
    expect(queries.getDownload).not.toHaveBeenCalled();
  });
});
