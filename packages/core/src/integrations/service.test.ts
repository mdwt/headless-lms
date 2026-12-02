import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { IntegrationsServiceImpl } from './service.js';
import { createIntegrationsRegistry } from './registry.js';
import {
  ActionInvocationError,
  AlreadyConnectedError,
  InvalidConfigError,
  UnknownIntegrationError,
  type Connection,
} from './model.js';
import {
  ConflictError,
  ForbiddenError,
  InvalidInputError,
  NotFoundError,
} from '../shared/errors.js';
import { z } from 'zod';
import { zodAction } from './zod.js';
import type { ConnectionsRepository, Integration, IntegrationsUnitOfWork } from './ports.js';
import type { CredentialStore, NewDomainEvent } from '../shared/ports.js';
import { actorWith } from '../organizations/index.js';

const ADMIN = actorWith({
  orgId: 'org-1',
  org: ['integrations:read', 'integrations:write', 'integrations:delete'],
});

// Inline integrations — the real ones (adapters/integrations/*) are adapter
// concerns; the core service only needs modules satisfying the port.
const stripe: Integration = {
  id: 'stripe',
  configSchema: () => ({ type: 'object', properties: { mode: { enum: ['live', 'test'] } } }),
  secretsSchema: () => ({ type: 'object', required: ['apiKey'] }),
  actions: [],
  validateConfig: (config) => {
    const mode = (config as Record<string, unknown>)?.mode;
    return mode === undefined || mode === 'live' || mode === 'test'
      ? { ok: true }
      : { ok: false, errors: ['mode: invalid'] };
  },
};
const slack: Integration = {
  id: 'slack',
  configSchema: () => ({ type: 'object' }),
  secretsSchema: () => ({ type: 'object', required: ['botToken'] }),
  validateConfig: () => ({ ok: true }),
  verifySecrets: async (secrets) =>
    secrets['botToken'] === 'xoxb-good' ? { ok: true } : { ok: false, errors: ['invalid_auth'] },
  actions: [
    {
      id: 'postMessageToChannel',
      description: 'Post a message to a channel.',
      inputSchema: () => ({ type: 'object' }),
      outputSchema: () => ({ type: 'object' }),
      invoke: async () => ({}),
    },
  ],
};

const SAMPLE: Connection = {
  orgId: 'org-1',
  id: 'con_1',
  integrationId: 'stripe',
  config: { mode: 'test' },
  active: true,
  credentialRef: 'crd_1',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

const registry = createIntegrationsRegistry([stripe, slack]);

function fakeRepo(over?: Partial<ConnectionsRepository>): ConnectionsRepository {
  return {
    insert: vi.fn().mockImplementation((_org, c) => Promise.resolve(c)),
    findById: vi.fn().mockResolvedValue(SAMPLE),
    findByIntegration: vi.fn().mockResolvedValue(null),
    update: vi.fn().mockResolvedValue(SAMPLE),
    delete: vi.fn().mockResolvedValue(true),
    ...over,
  };
}

function fakeCredentials(over?: Partial<CredentialStore>): CredentialStore {
  return {
    store: vi.fn().mockResolvedValue('crd_1'),
    reveal: vi.fn().mockResolvedValue({ apiKey: 'sk_live_x' }),
    update: vi.fn().mockResolvedValue(undefined),
    destroy: vi.fn().mockResolvedValue(undefined),
    ...over,
  };
}

/** Pass-through unit of work over the same fakes the service reads with —
 *  the scope's tx-bound repos ARE the fakes, plus a capturing appender. */
function build(repo = fakeRepo(), credentials = fakeCredentials()) {
  const appended: NewDomainEvent[] = [];
  const append = vi.fn(async (events: NewDomainEvent[]) => {
    appended.push(...events);
  });
  const uow: IntegrationsUnitOfWork = {
    run: (fn) => fn({ connections: repo, credentials, outbox: { append } }),
  };
  const svc = new IntegrationsServiceImpl({
    registry,
    repo,
    uow,
    credentials,
  });
  return { svc, repo, credentials, append, appended };
}

beforeAll(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-02T00:00:00Z'));
});
afterAll(() => {
  vi.useRealTimers();
});

describe('IntegrationsRegistry', () => {
  it('resolves declared integrations and rejects duplicates', () => {
    expect(registry.get('stripe')?.id).toBe('stripe');
    expect(registry.get('strope')).toBeNull();
    expect(registry.list().map((i) => i.id)).toEqual(['stripe', 'slack']);
    expect(() => createIntegrationsRegistry([stripe, stripe])).toThrow(/duplicate/);
  });
});

describe('IntegrationsService', () => {
  it("available exposes each declared integration's id, config schema, and actions", () => {
    const { svc } = build();
    const available = svc.available(ADMIN);
    expect(available.map((a) => a.id)).toEqual(['stripe', 'slack']);
    expect(available[0]?.configSchema).toHaveProperty('type', 'object');
    expect(available[0]?.secretsSchema).toHaveProperty('required', ['apiKey']);
    expect(available[0]?.actions).toEqual([]);
    expect(available[1]?.actions).toEqual([
      {
        id: 'postMessageToChannel',
        description: 'Post a message to a channel.',
        inputSchema: { type: 'object' },
        outputSchema: { type: 'object' },
      },
    ]);
  });

  it('connect stores the credential, inserts the connection, appends created — one scope', async () => {
    const { svc, repo, credentials, appended } = build();
    const conn = await svc.connect(
      {
        integrationId: 'stripe',
        secrets: { apiKey: 'sk_live_x' },
        config: { mode: 'live' },
      },
      ADMIN,
    );
    expect(credentials.store).toHaveBeenCalledWith('org-1', { apiKey: 'sk_live_x' });
    expect(conn.credentialRef).toBe('crd_1');
    expect(conn.active).toBe(true);
    expect(repo.insert).toHaveBeenCalled();
    expect(appended).toEqual([
      expect.objectContaining({
        type: 'integration.connection.created',
        orgId: 'org-1',
        data: conn,
      }),
    ]);
  });

  it('connect rejects an undeclared integration id', async () => {
    const { svc, credentials } = build();
    await expect(
      svc.connect({ integrationId: 'strope', secrets: { apiKey: 'x' } }, ADMIN),
    ).rejects.toThrow(UnknownIntegrationError);
    expect(credentials.store).not.toHaveBeenCalled();
  });

  it("connect rejects config the integration's validator refuses", async () => {
    const { svc, credentials } = build();
    await expect(
      svc.connect(
        {
          integrationId: 'stripe',
          secrets: { apiKey: 'x' },
          config: { mode: 'sandbox' },
        },
        ADMIN,
      ),
    ).rejects.toThrow(InvalidConfigError);
    expect(credentials.store).not.toHaveBeenCalled();
  });

  it('connect refuses secrets the integration does not accept, storing nothing', async () => {
    const { svc, credentials, repo } = build();
    await expect(
      svc.connect(
        { integrationId: 'slack', secrets: { botToken: 'xoxb-fake' }, config: {} },
        ADMIN,
      ),
    ).rejects.toThrow(new InvalidInputError('The slack credentials were refused: invalid_auth'));
    expect(credentials.store).not.toHaveBeenCalled();
    expect(repo.insert).not.toHaveBeenCalled();
    await expect(
      svc.connect(
        { integrationId: 'slack', secrets: { botToken: 'xoxb-good' }, config: {} },
        ADMIN,
      ),
    ).resolves.toMatchObject({ integrationId: 'slack' });
  });

  it('reconnect refuses secrets the integration does not accept, keeping the stored ones', async () => {
    const { svc, credentials } = build(
      fakeRepo({ findById: vi.fn().mockResolvedValue({ ...SAMPLE, integrationId: 'slack' }) }),
    );
    await expect(svc.reconnect('con_1', { botToken: 'xoxb-fake' }, ADMIN)).rejects.toThrow(
      InvalidInputError,
    );
    expect(credentials.update).not.toHaveBeenCalled();
  });

  it('connect rejects a second connection for the same integration', async () => {
    const { svc, credentials } = build(
      fakeRepo({ findByIntegration: vi.fn().mockResolvedValue(SAMPLE) }),
    );
    await expect(
      svc.connect({ integrationId: 'stripe', secrets: { apiKey: 'x' } }, ADMIN),
    ).rejects.toThrow(AlreadyConnectedError);
    expect(credentials.store).not.toHaveBeenCalled();
  });

  it('connect appends nothing when the credential write fails (atomic scope aborts)', async () => {
    const { svc, repo, append } = build(
      fakeRepo(),
      fakeCredentials({ store: vi.fn().mockRejectedValue(new Error('crypto down')) }),
    );
    await expect(
      svc.connect({ integrationId: 'stripe', secrets: { apiKey: 'x' } }, ADMIN),
    ).rejects.toThrow('crypto down');
    expect(repo.insert).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });

  it('reconnect replaces the secrets in place (same ref), appends updated', async () => {
    const { svc, credentials, appended } = build();
    await svc.reconnect('con_1', { apiKey: 'sk_live_new' }, ADMIN);
    expect(credentials.update).toHaveBeenCalledWith('org-1', 'crd_1', { apiKey: 'sk_live_new' });
    expect(appended).toEqual([
      expect.objectContaining({
        type: 'integration.connection.updated',
        data: SAMPLE,
      }),
    ]);
  });

  it("configure validates the new config against the connection's integration", async () => {
    const { svc } = build();
    await expect(svc.configure('con_1', { config: { mode: 'nope' } }, ADMIN)).rejects.toThrow(
      InvalidConfigError,
    );
  });

  it('configure patches config/active, appends updated', async () => {
    const { svc, repo, appended } = build();
    await svc.configure('con_1', { active: false }, ADMIN);
    expect(repo.update).toHaveBeenCalledWith('org-1', 'con_1', {
      active: false,
      updatedAt: new Date('2026-01-02T00:00:00.000Z'),
    });
    expect(appended).toEqual([
      expect.objectContaining({
        type: 'integration.connection.updated',
        data: SAMPLE,
      }),
    ]);
  });

  it('disconnect destroys the credential and the connection, appends removed', async () => {
    const { svc, repo, credentials, appended } = build();
    await expect(svc.disconnect('con_1', ADMIN)).resolves.toBeUndefined();
    expect(credentials.destroy).toHaveBeenCalledWith('org-1', 'crd_1');
    expect(repo.delete).toHaveBeenCalledWith('org-1', 'con_1');
    // The connection row holds an FK onto the credential row — it must go first.
    const deleteOrder = (repo.delete as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0]!;
    const destroyOrder = (credentials.destroy as ReturnType<typeof vi.fn>).mock
      .invocationCallOrder[0]!;
    expect(deleteOrder).toBeLessThan(destroyOrder);
    expect(appended).toEqual([
      expect.objectContaining({
        type: 'integration.connection.removed',
        data: SAMPLE,
      }),
    ]);
  });

  it('reconnect/disconnect throw NotFoundError for an unknown connection', async () => {
    const { svc, credentials, append } = build(
      fakeRepo({ findById: vi.fn().mockResolvedValue(null) }),
    );
    await expect(svc.reconnect('nope', { apiKey: 'x' }, ADMIN)).rejects.toThrow(NotFoundError);
    await expect(svc.disconnect('nope', ADMIN)).rejects.toThrow(NotFoundError);
    expect(credentials.update).not.toHaveBeenCalled();
    expect(credentials.destroy).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });

  it("getByIntegration resolves a consumer's connection", async () => {
    const repo = fakeRepo({ findByIntegration: vi.fn().mockResolvedValue(SAMPLE) });
    const { svc } = build(repo);
    const conn = await svc.getByIntegration('org-1', 'stripe');
    expect(conn?.credentialRef).toBe('crd_1');
    expect(repo.findByIntegration).toHaveBeenCalledWith('org-1', 'stripe');
  });

  const SLACK_CONNECTION: Connection = {
    ...SAMPLE,
    id: 'con_2',
    integrationId: 'slack',
    config: { defaultChannel: '#general' },
    credentialRef: 'crd_2',
  };

  it('invoke reveals the credential and runs the action with the connection config', async () => {
    const invoke = vi.spyOn(slack.actions[0]!, 'invoke').mockResolvedValue({ channels: [] });
    const { svc, credentials } = build(
      fakeRepo({ findById: vi.fn().mockResolvedValue(SLACK_CONNECTION) }),
      fakeCredentials({ reveal: vi.fn().mockResolvedValue({ botToken: 't' }) }),
    );
    const output = await svc.invoke('con_2', 'postMessageToChannel', { limit: 5 }, ADMIN);
    expect(credentials.reveal).toHaveBeenCalledWith('org-1', 'crd_2');
    expect(invoke).toHaveBeenCalledWith(
      { secrets: { botToken: 't' }, config: { defaultChannel: '#general' } },
      { limit: 5 },
    );
    expect(output).toEqual({ channels: [] });
    invoke.mockRestore();
  });

  it('invoke rejects a missing connection, an inactive one, and an unknown action', async () => {
    const { svc } = build(fakeRepo({ findById: vi.fn().mockResolvedValue(null) }));
    await expect(svc.invoke('nope', 'x', {}, ADMIN)).rejects.toThrow(NotFoundError);

    const inactive = build(
      fakeRepo({ findById: vi.fn().mockResolvedValue({ ...SLACK_CONNECTION, active: false }) }),
    );
    await expect(inactive.svc.invoke('con_2', 'x', {}, ADMIN)).rejects.toThrow(ConflictError);

    const unknownAction = build(
      fakeRepo({ findById: vi.fn().mockResolvedValue(SLACK_CONNECTION) }),
    );
    await expect(unknownAction.svc.invoke('con_2', 'nope', {}, ADMIN)).rejects.toThrow(
      NotFoundError,
    );
  });

  it('invoke wraps an action failure in ActionInvocationError', async () => {
    const invoke = vi
      .spyOn(slack.actions[0]!, 'invoke')
      .mockRejectedValue(new Error('slack said no'));
    const { svc } = build(fakeRepo({ findById: vi.fn().mockResolvedValue(SLACK_CONNECTION) }));
    await expect(svc.invoke('con_2', 'postMessageToChannel', {}, ADMIN)).rejects.toThrow(
      /slack said no/,
    );
    await expect(svc.invoke('con_2', 'postMessageToChannel', {}, ADMIN)).rejects.toBeInstanceOf(
      ActionInvocationError,
    );
    invoke.mockRestore();
  });
});

describe('action input', () => {
  it('answers input the action refuses as invalid input, not as a failed call', async () => {
    const run = vi.fn(async () => ({ channels: [] }));
    const listChannels = zodAction({
      id: 'listChannels',
      description: 'List channels',
      input: z.object({ limit: z.number().int() }),
      output: z.object({ channels: z.array(z.string()) }),
      run,
    });
    const invoke = vi.spyOn(slack.actions[0]!, 'invoke').mockImplementation(listChannels.invoke);
    const { svc } = build(
      fakeRepo({
        findById: vi.fn().mockResolvedValue({
          orgId: 'org-1',
          id: 'con_2',
          integrationId: 'slack',
          active: true,
          config: { defaultChannel: '#general' },
          credentialRef: 'crd_2',
        }),
      }),
      fakeCredentials({ reveal: vi.fn().mockResolvedValue({ botToken: 't' }) }),
    );
    const refused = svc.invoke('con_2', 'postMessageToChannel', { limit: 'x' }, ADMIN);
    await expect(refused).rejects.toBeInstanceOf(InvalidInputError);
    await expect(refused).rejects.toThrow(/limit/);
    expect(run).not.toHaveBeenCalled();
    invoke.mockRestore();
  });
});

describe('logging', () => {
  it('logs the connection lifecycle at info and rejections at warn', async () => {
    const { createCapturingLogger } = await import('../shared/logger.js');
    const { logger, entries } = createCapturingLogger();
    const repo = fakeRepo();
    const credentials = fakeCredentials();
    const appended: NewDomainEvent[] = [];
    const uow: IntegrationsUnitOfWork = {
      run: (fn) =>
        fn({
          connections: repo,
          credentials,
          outbox: { append: async (e) => void appended.push(...e) },
        }),
    };
    const svc = new IntegrationsServiceImpl({
      registry,
      repo,
      uow,
      credentials,
      logger,
    });

    const connection = await svc.connect(
      {
        integrationId: 'slack',
        config: {},
        secrets: { botToken: 'xoxb-good' },
      },
      ADMIN,
    );
    await svc.disconnect(connection.id, ADMIN);
    await expect(svc.connect({ integrationId: 'nope', secrets: {} }, ADMIN)).rejects.toThrow(
      UnknownIntegrationError,
    );

    expect(entries.map((e) => [e.level, e.msg])).toEqual([
      ['info', 'integration connected'],
      ['info', 'integration disconnected'],
      ['warn', 'unknown integration rejected'],
    ]);
    expect(entries[0]?.meta).toMatchObject({
      orgId: 'org-1',
      integrationId: 'slack',
      connectionId: connection.id,
    });
  });
});

describe('IntegrationsService permissions', () => {
  it('refuses every permission-declared method to an actor who holds nothing', async () => {
    const { svc, repo } = build();
    const nobody = actorWith({ orgId: 'org-1' });
    expect(() => svc.available(nobody)).toThrow(ForbiddenError);
    await expect(
      svc.connect({ integrationId: 'stripe', secrets: { apiKey: 'x' } }, nobody),
    ).rejects.toThrow(ForbiddenError);
    await expect(svc.reconnect('con_1', { apiKey: 'x' }, nobody)).rejects.toThrow(ForbiddenError);
    await expect(svc.configure('con_1', { active: false }, nobody)).rejects.toThrow(ForbiddenError);
    await expect(svc.disconnect('con_1', nobody)).rejects.toThrow(ForbiddenError);
    await expect(svc.invoke('con_1', 'x', {}, nobody)).rejects.toThrow(ForbiddenError);
    expect(repo.findById).not.toHaveBeenCalled();
  });

  it('refuses an Instructor on one course every integration action', async () => {
    const { svc, repo } = build();
    const james = actorWith({
      orgId: 'org-1',
      content: { crs_1: ['courses:read', 'courses:write', 'courses:moderate', 'progress:read'] },
    });
    expect(() => svc.available(james)).toThrow(ForbiddenError);
    await expect(
      svc.connect({ integrationId: 'stripe', secrets: { apiKey: 'x' } }, james),
    ).rejects.toThrow(ForbiddenError);
    await expect(svc.invoke('con_1', 'x', {}, james)).rejects.toThrow(ForbiddenError);
    expect(repo.findById).not.toHaveBeenCalled();
  });

  it('needs integrations:delete to disconnect, write alone is refused', async () => {
    const { svc } = build();
    const writer = actorWith({ orgId: 'org-1', org: ['integrations:write'] });
    await expect(svc.disconnect('con_1', writer)).rejects.toThrow(ForbiddenError);
  });
});
