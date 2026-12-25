import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { Container } from '../../app/container.js';
import { registerAuth } from '../plugins/auth.js';
import { errorHandler } from '../plugins/error-handler.js';
import { eventsRoutes } from './events.js';
import { mcpEndpoints } from '../../app/mcp-endpoints.js';
import { actorWith } from '@headless-lms/core/organizations';
import { eventDetailSchema } from '@headless-lms/core/schemas';
import { ConflictError, NotFoundError } from '@headless-lms/core/shared/errors';
import type { EventCalendarEntry, EventDetail } from '@headless-lms/core/types';
import { resolvedCaller, resolvesTo } from '../test-caller.js';

const ORG = { id: 'org_1', name: 'Acme', slug: 'acme', externalId: 'org_1' };
const JAMES = actorWith({ id: 'ou_james', orgId: ORG.id });
const STARTS = new Date('2026-05-12T16:00:00Z');
const ENDS = new Date('2026-05-12T17:00:00Z');
const EVENT: EventDetail = {
  orgId: ORG.id,
  id: 'evn_1',
  type: 'event',
  title: 'Conversation practice',
  description: '',
  thumbnailAssetId: null,
  thumbnailUrl: null,
  status: 'published',
  startsAt: STARTS,
  endsAt: ENDS,
  timeZone: 'Europe/London',
  location: { venue: null, online: { url: 'https://meet.test/abc', details: null } },
  recording: null,
  settings: { type: 'public', capacity: 20, notifications: true, replay: true },
  createdAt: STARTS,
  updatedAt: STARTS,
  attendeeCount: 1,
  placesLeft: 19,
  attendees: [{ orgUserId: 'ou_emma', name: 'Emma Stone', avatarUrl: null }],
  attending: true,
  files: [
    {
      orgId: ORG.id,
      id: 'eva_1',
      eventId: 'evn_1',
      assetId: 'ast_1',
      seq: 0,
      displayName: 'Slides',
      createdAt: STARTS,
      updatedAt: STARTS,
      filename: 'slides.pdf',
      contentType: 'application/pdf',
      size: 2048,
      url: 'https://signed.test/slides',
    },
  ],
};
const { files: _files, ...ROW } = EVENT;
const ENTRY: EventCalendarEntry = {
  id: 'evn_1',
  title: 'Conversation practice',
  status: 'published',
  startsAt: STARTS,
  endsAt: ENDS,
  location: EVENT.location,
  appDomain: 'https://community.test',
};

const queries = {
  listEvents: vi.fn(async () => ({ rows: [ROW], total: 1, page: 1, pageSize: 20 })),
  getEvent: vi.fn(async () => EVENT),
  getEventCalendarEntry: vi.fn(async () => ENTRY),
};
const content = {
  createEvent: vi.fn(async () => 'evn_1'),
  updateEvent: vi.fn(async () => undefined),
  cancelEvent: vi.fn(async () => undefined),
  deleteEvent: vi.fn(async () => undefined),
  addEventAsset: vi.fn(async () => undefined),
  reorderEventAssets: vi.fn(async () => undefined),
  renameEventAsset: vi.fn(async () => undefined),
  removeEventAsset: vi.fn(async () => undefined),
};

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
  await eventsRoutes(app, container);
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('event routes', () => {
  it('lists events through the query with every filter read from the query string', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/events?search=call&status=published,canceled&when=past&attending=true&sort=-startsAt&from=2026-05-01T00:00:00Z&to=2026-06-01T00:00:00Z&page=2&pageSize=5',
    });

    expect(res.statusCode).toBe(200);
    expect(queries.listEvents).toHaveBeenCalledWith(
      {
        page: 2,
        pageSize: 5,
        search: 'call',
        status: ['published', 'canceled'],
        when: ['past'],
        attending: true,
        sort: '-startsAt',
        from: new Date('2026-05-01T00:00:00Z'),
        to: new Date('2026-06-01T00:00:00Z'),
      },
      JAMES,
    );
    expect(res.json().rows[0]).toMatchObject({ id: 'evn_1', attendeeCount: 1, attending: true });
    expect(res.json().rows[0]).not.toHaveProperty('files');
  });

  it('refuses a sort key, a status or a when value the list does not have', async () => {
    for (const query of ['sort=createdAt', 'status=ended', 'when=soon', 'attending=maybe']) {
      const res = await app.inject({ method: 'GET', url: `/api/events?${query}` });
      expect(res.statusCode, query).toBe(400);
    }
    expect(queries.listEvents).not.toHaveBeenCalled();
  });

  it('returns one event as the query reads it, in the documented shape', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/events/evn_1' });

    expect(res.statusCode).toBe(200);
    expect(queries.getEvent).toHaveBeenCalledWith('evn_1', JAMES);
    expect(eventDetailSchema.parse(res.json())).toEqual(EVENT);
  });

  it('answers 404 when the query does not find the event', async () => {
    queries.getEvent.mockRejectedValueOnce(new NotFoundError('Event', 'evn_9'));

    const res = await app.inject({ method: 'GET', url: '/api/events/evn_9' });

    expect(res.statusCode).toBe(404);
  });

  it('serves the calendar file rendered from the calendar entry', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/events/evn_1/calendar' });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/calendar; charset=utf-8');
    expect(res.headers['content-disposition']).toBe('attachment; filename="evn_1.ics"');
    expect(queries.getEventCalendarEntry).toHaveBeenCalledWith('evn_1', JAMES);
    expect(res.body).toContain('BEGIN:VEVENT\r\nUID:evn_1\r\n');
    expect(res.body).toContain('SUMMARY:Conversation practice\r\n');
    expect(res.body).toContain('URL:https://community.test/events/evn_1\r\n');
    expect(res.body).toContain('CONFERENCE;VALUE=URI:https://meet.test/abc\r\n');
  });

  it('no longer serves the member event reads or the file list', async () => {
    for (const url of [
      '/api/member/events',
      '/api/member/events/evn_1',
      '/api/member/events/evn_1/calendar',
      '/api/events/evn_1/assets',
    ]) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(404);
    }
    expect(queries.getEvent).not.toHaveBeenCalled();
  });

  it('creates an event and returns it as the query reads it afterwards', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/events',
      payload: {
        title: 'Conversation practice',
        startsAt: '2026-05-12T16:00:00Z',
        endsAt: '2026-05-12T17:00:00Z',
        timeZone: 'Europe/London',
      },
    });

    expect(res.statusCode).toBe(201);
    expect(content.createEvent).toHaveBeenCalledWith(
      {
        title: 'Conversation practice',
        description: '',
        startsAt: STARTS,
        endsAt: ENDS,
        timeZone: 'Europe/London',
      },
      JAMES,
    );
    expect(queries.getEvent).toHaveBeenCalledWith('evn_1', JAMES);
    expect(res.json().id).toBe('evn_1');
  });

  it('runs each command on an event and then reads the event once', async () => {
    const calls = [
      {
        request: { method: 'PATCH' as const, url: '/api/events/evn_1', payload: { title: 'New' } },
        command: content.updateEvent,
        args: ['evn_1', { title: 'New' }, JAMES],
      },
      {
        request: { method: 'POST' as const, url: '/api/events/evn_1/cancel' },
        command: content.cancelEvent,
        args: ['evn_1', JAMES],
      },
      {
        request: {
          method: 'POST' as const,
          url: '/api/events/evn_1/assets',
          payload: { assetId: 'ast_1' },
        },
        command: content.addEventAsset,
        args: ['evn_1', { assetId: 'ast_1' }, JAMES],
      },
      {
        request: {
          method: 'PUT' as const,
          url: '/api/events/evn_1/assets/order',
          payload: { assetIds: ['ast_2', 'ast_1'] },
        },
        command: content.reorderEventAssets,
        args: ['evn_1', ['ast_2', 'ast_1'], JAMES],
      },
      {
        request: {
          method: 'PATCH' as const,
          url: '/api/events/evn_1/assets/ast_1',
          payload: { displayName: null },
        },
        command: content.renameEventAsset,
        args: ['evn_1', 'ast_1', null, JAMES],
      },
      {
        request: { method: 'DELETE' as const, url: '/api/events/evn_1/assets/ast_1' },
        command: content.removeEventAsset,
        args: ['evn_1', 'ast_1', JAMES],
      },
    ];
    for (const call of calls) {
      vi.clearAllMocks();
      const res = await app.inject(call.request);
      expect(res.statusCode, call.request.url).toBe(200);
      expect(call.command).toHaveBeenCalledWith(...call.args);
      expect(queries.getEvent).toHaveBeenCalledTimes(1);
      expect(queries.getEvent).toHaveBeenCalledWith('evn_1', JAMES);
      expect(res.json().files).toHaveLength(1);
    }
  });

  it('does not read the event when the command refuses', async () => {
    content.updateEvent.mockRejectedValueOnce(new NotFoundError('Event', 'evn_1'));

    const res = await app.inject({
      method: 'PATCH',
      url: '/api/events/evn_1',
      payload: { title: 'New' },
    });

    expect(res.statusCode).toBe(404);
    expect(queries.getEvent).not.toHaveBeenCalled();
  });

  it('answers 409 when the file is a video that cannot be saved', async () => {
    content.addEventAsset.mockRejectedValueOnce(
      new ConflictError('An event cannot use a video that has no file to save.'),
    );

    const res = await app.inject({
      method: 'POST',
      url: '/api/events/evn_1/assets',
      payload: { assetId: 'ast_1' },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      message: 'An event cannot use a video that has no file to save.',
    });
    expect(queries.getEvent).not.toHaveBeenCalled();
  });

  it('deletes an event without reading it', async () => {
    const res = await app.inject({ method: 'DELETE', url: '/api/events/evn_1' });

    expect(res.statusCode).toBe(204);
    expect(content.deleteEvent).toHaveBeenCalledWith('evn_1', JAMES);
    expect(queries.getEvent).not.toHaveBeenCalled();
  });
});
