import { describe, expect, it } from 'vitest';
import { OWNER, runCase, toolSpecs, type ToolCase } from '../test-support.js';
import { eventTools } from './events.js';

const files = [{ assetId: 'ast_1', displayName: 'Slides' }];
const location = {
  venue: null,
  online: { url: 'https://zoom.us/j/123', details: 'Passcode 4821' },
};

const cases: ToolCase[] = [
  {
    tool: 'list_events',
    args: { status: 'published', from: '2026-05-01T00:00:00Z' },
    service: 'content.listEvents',
    expected: [
      { page: 1, pageSize: 20, status: 'published', from: new Date('2026-05-01T00:00:00Z') },
      OWNER,
    ],
  },
  {
    tool: 'get_event',
    args: { eventId: 'evn_1' },
    service: 'content.getEvent',
    expected: ['evn_1', OWNER],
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
  },
  {
    tool: 'update_event',
    args: { eventId: 'evn_1', status: 'published', settings: { capacity: null } },
    service: 'content.updateEvent',
    expected: ['evn_1', { status: 'published', settings: { capacity: null } }, OWNER],
  },
  {
    tool: 'cancel_event',
    args: { eventId: 'evn_1' },
    service: 'content.cancelEvent',
    expected: ['evn_1', OWNER],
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
    tool: 'list_event_files',
    args: { eventId: 'evn_1' },
    service: 'content.listEventAssets',
    expected: ['evn_1', OWNER],
    returns: files,
  },
  {
    tool: 'add_event_file',
    args: { eventId: 'evn_1', assetId: 'ast_1' },
    service: 'content.addEventAsset',
    expected: ['evn_1', { assetId: 'ast_1' }, OWNER],
    returns: files,
  },
  {
    tool: 'rename_event_file',
    args: { eventId: 'evn_1', assetId: 'ast_1', displayName: 'Slides' },
    service: 'content.renameEventAsset',
    expected: ['evn_1', 'ast_1', 'Slides', OWNER],
    returns: files,
  },
  {
    tool: 'reorder_event_files',
    args: { eventId: 'evn_1', assetIds: ['ast_2', 'ast_1'] },
    service: 'content.reorderEventAssets',
    expected: ['evn_1', ['ast_2', 'ast_1'], OWNER],
    returns: files,
  },
  {
    tool: 'remove_event_file',
    args: { eventId: 'evn_1', assetId: 'ast_1' },
    service: 'content.removeEventAsset',
    expected: ['evn_1', 'ast_1', OWNER],
    returns: [],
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
      ['list_event_files', 'read', true, false],
      ['add_event_file', 'write', false, false],
      ['rename_event_file', 'write', true, false],
      ['reorder_event_files', 'write', true, false],
      ['remove_event_file', 'destructive', true, false],
    ]);
  });

  it.each(cases)('$tool calls $service once', (c) => runCase(eventTools, c));
});
