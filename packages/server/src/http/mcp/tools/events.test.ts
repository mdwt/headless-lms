import { describe, expect, it } from 'vitest';
import { OWNER, runCase, toolSpecs, type ToolCase } from '../test-support.js';
import { EventDetail } from '../../schemas/index.js';
import { eventTools } from './events.js';

const AT = new Date('2026-05-12T16:00:00.000Z');
const location = {
  venue: null,
  online: { url: 'https://zoom.us/j/123', details: 'Passcode 4821' },
};
const ROW = {
  orgId: 'org_1',
  id: 'evn_1',
  type: 'event',
  title: 'Conversation practice',
  description: '',
  thumbnailAssetId: null,
  thumbnailUrl: null,
  status: 'published',
  startsAt: AT,
  endsAt: AT,
  timeZone: 'Europe/London',
  location,
  recording: null,
  settings: { type: 'public', capacity: 20, notifications: true, replay: true },
  createdAt: AT,
  updatedAt: AT,
  attendeeCount: 1,
  placesLeft: 19,
  attendees: [{ orgUserId: 'ou_emma', name: 'Emma Stone', avatarUrl: null }],
  attending: false,
};
const EVENT = {
  ...ROW,
  files: [
    {
      orgId: 'org_1',
      id: 'eva_1',
      eventId: 'evn_1',
      assetId: 'ast_1',
      seq: 0,
      displayName: 'Slides',
      createdAt: AT,
      updatedAt: AT,
      filename: 'slides.pdf',
      contentType: 'application/pdf',
      size: 2048,
      url: 'https://signed.test/slides',
    },
  ],
};
const getEvent = {
  service: 'queries.content.getEvent',
  expected: ['evn_1', OWNER],
  returns: EVENT,
};

const cases: ToolCase[] = [
  {
    tool: 'list_events',
    args: { status: 'published', from: '2026-05-01T00:00:00Z' },
    service: 'queries.content.listEvents',
    expected: [
      { page: 1, pageSize: 20, status: ['published'], from: new Date('2026-05-01T00:00:00Z') },
      OWNER,
    ],
    returns: { rows: [ROW], total: 1, page: 1, pageSize: 20 },
  },
  {
    tool: 'list_events',
    args: { when: ['past', 'upcoming'], attending: 'true', sort: '-startsAt' },
    service: 'queries.content.listEvents',
    expected: [
      { page: 1, pageSize: 20, when: ['past', 'upcoming'], attending: true, sort: '-startsAt' },
      OWNER,
    ],
    returns: { rows: [], total: 0, page: 1, pageSize: 20 },
  },
  {
    tool: 'get_event',
    args: { eventId: 'evn_1' },
    service: 'queries.content.getEvent',
    expected: ['evn_1', OWNER],
    returns: EVENT,
  },
  {
    tool: 'create_event',
    args: {
      title: 'Conversation practice',
      startsAt: '2026-05-12T16:00:00Z',
      endsAt: '2026-05-12T17:00:00Z',
      timeZone: 'Europe/London',
      location,
      settings: { type: 'public', capacity: 20 },
    },
    service: 'content.createEvent',
    expected: [
      {
        title: 'Conversation practice',
        description: '',
        startsAt: new Date('2026-05-12T16:00:00Z'),
        endsAt: new Date('2026-05-12T17:00:00Z'),
        timeZone: 'Europe/London',
        location,
        settings: { type: 'public', capacity: 20 },
      },
      OWNER,
    ],
    returns: 'evn_1',
    reads: getEvent,
  },
  {
    tool: 'update_event',
    args: { eventId: 'evn_1', status: 'published', settings: { capacity: null } },
    service: 'content.updateEvent',
    expected: ['evn_1', { status: 'published', settings: { capacity: null } }, OWNER],
    returns: undefined,
    reads: getEvent,
  },
  {
    tool: 'cancel_event',
    args: { eventId: 'evn_1' },
    service: 'content.cancelEvent',
    expected: ['evn_1', OWNER],
    returns: undefined,
    reads: getEvent,
  },
  {
    tool: 'delete_event',
    args: { eventId: 'evn_1' },
    service: 'content.deleteEvent',
    expected: ['evn_1', OWNER],
    returns: undefined,
  },
  {
    tool: 'list_event_attendees',
    args: { eventId: 'evn_1', page: 2 },
    service: 'queries.entitlements.listEventAttendees',
    expected: ['evn_1', { page: 2, pageSize: 20 }, OWNER],
    returns: {
      rows: [
        {
          orgUserId: 'ou_emma',
          name: 'Emma Stone',
          email: 'emma@example.com',
          avatarUrl: null,
          source: 'bundle',
          grantedAt: new Date('2026-05-01T09:00:00.000Z'),
        },
      ],
      total: 21,
      page: 2,
      pageSize: 20,
    },
  },
  {
    tool: 'get_event_analytics',
    args: { eventId: 'evn_1' },
    service: 'queries.entitlements.getEventAnalytics',
    expected: ['evn_1', OWNER],
    returns: {
      eventId: 'evn_1',
      attendees: 9,
      bySource: { self: 6, manual: 1, automation: 1, bundle: 1 },
      revoked: 2,
      grantsOverTime: [{ date: '2026-05-01', count: 8 }],
    },
  },
  {
    tool: 'add_event_asset',
    args: { eventId: 'evn_1', assetId: 'ast_1' },
    service: 'content.addEventAsset',
    expected: ['evn_1', { assetId: 'ast_1' }, OWNER],
    returns: undefined,
    reads: getEvent,
  },
  {
    tool: 'rename_event_asset',
    args: { eventId: 'evn_1', assetId: 'ast_1', displayName: 'Slides' },
    service: 'content.renameEventAsset',
    expected: ['evn_1', 'ast_1', 'Slides', OWNER],
    returns: undefined,
    reads: getEvent,
  },
  {
    tool: 'reorder_event_assets',
    args: { eventId: 'evn_1', assetIds: ['ast_2', 'ast_1'] },
    service: 'content.reorderEventAssets',
    expected: ['evn_1', ['ast_2', 'ast_1'], OWNER],
    returns: undefined,
    reads: getEvent,
  },
  {
    tool: 'remove_event_asset',
    args: { eventId: 'evn_1', assetId: 'ast_1' },
    service: 'content.removeEventAsset',
    expected: ['evn_1', 'ast_1', OWNER],
    returns: undefined,
    reads: getEvent,
  },
];

describe('event tools', () => {
  it('declare their operation and hints', () => {
    expect(toolSpecs(eventTools)).toEqual([
      ['list_events', 'read', true, false],
      ['get_event', 'read', true, false],
      ['create_event', 'write', false, false],
      ['update_event', 'write', true, false],
      ['cancel_event', 'destructive', false, false],
      ['delete_event', 'destructive', true, false],
      ['list_event_attendees', 'read', true, false],
      ['get_event_analytics', 'read', true, false],
      ['add_event_asset', 'write', false, false],
      ['rename_event_asset', 'write', true, false],
      ['reorder_event_assets', 'write', true, false],
      ['remove_event_asset', 'destructive', true, false],
    ]);
  });

  it.each(cases)('$tool calls $service once', (c) => runCase(eventTools, c));

  it('declares the event as the output of every tool that returns one', () => {
    const returning = eventTools.filter((tool) => tool.output === EventDetail);
    expect(returning.map((tool) => tool.name)).toEqual([
      'get_event',
      'create_event',
      'update_event',
      'cancel_event',
      'add_event_asset',
      'rename_event_asset',
      'reorder_event_assets',
      'remove_event_asset',
    ]);
  });
});
