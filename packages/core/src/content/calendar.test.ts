import { describe, expect, it } from 'vitest';
import type { EventCalendarEntry } from '../types/index.js';
import { eventCalendar } from './calendar.js';

const NOW = new Date('2026-05-10T12:00:00Z');

const VENUE = {
  name: 'The Library',
  address: {
    line1: '1 High St',
    line2: null,
    city: 'London',
    region: null,
    postalCode: 'N1 1AA',
    country: 'GB',
  },
};

const ONLINE = { url: 'https://zoom.us/j/123', details: 'Passcode 4821' };

const ENTRY: EventCalendarEntry = {
  id: 'evn_1',
  title: 'Conversation practice',
  status: 'published',
  startsAt: new Date('2026-05-12T16:00:00Z'),
  endsAt: new Date('2026-05-12T17:00:00Z'),
  location: { venue: VENUE, online: ONLINE },
  appDomain: 'https://app.test',
};

describe('eventCalendar', () => {
  it('writes one VEVENT with the times, the title and the event page', () => {
    expect(eventCalendar(ENTRY, NOW)).toBe(
      [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Headless LMS//Events//EN',
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        'BEGIN:VEVENT',
        'UID:evn_1',
        'DTSTAMP:20260510T120000Z',
        'DTSTART:20260512T160000Z',
        'DTEND:20260512T170000Z',
        'SUMMARY:Conversation practice',
        'DESCRIPTION:https://app.test/events/evn_1',
        'URL:https://app.test/events/evn_1',
        'LOCATION:The Library\\, 1 High St\\, London\\, N1 1AA\\, GB',
        'CONFERENCE;VALUE=URI:https://zoom.us/j/123',
        'END:VEVENT',
        'END:VCALENDAR',
        '',
      ].join('\r\n'),
    );
  });

  it('ends every line with CRLF and writes no bare line break', () => {
    const ics = eventCalendar({ ...ENTRY, title: 'Conversation\npractice\r\nfor two' }, NOW);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain('SUMMARY:Conversation\\npractice\\nfor two\r\n');
    expect(ics.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
  });

  it('builds the event page from the app domain and the encoded event id', () => {
    const ics = eventCalendar({ ...ENTRY, id: 'evn 1/2' }, NOW);
    expect(ics).toContain('UID:evn 1/2\r\n');
    expect(ics).toContain('DESCRIPTION:https://app.test/events/evn%201%2F2\r\n');
    expect(ics).toContain('URL:https://app.test/events/evn%201%2F2\r\n');
  });

  it('leaves the event page link out when the entry has no app domain', () => {
    const ics = eventCalendar({ ...ENTRY, appDomain: null }, NOW);
    expect(ics).toContain('SUMMARY:Conversation practice\r\n');
    expect(ics).not.toContain('URL:');
    expect(ics).not.toContain('DESCRIPTION:');
    expect(ics).toContain('LOCATION:The Library');
  });

  it('writes no location and no meeting link when the event has neither a venue nor a meeting', () => {
    const ics = eventCalendar({ ...ENTRY, location: { venue: null, online: null } }, NOW);
    expect(ics).not.toContain('LOCATION');
    expect(ics).not.toContain('CONFERENCE');
    expect(ics).toContain('SUMMARY:Conversation practice\r\n');
    expect(ics).toContain('URL:https://app.test/events/evn_1\r\n');
  });

  it('writes the venue with the parts of its address that are set, and no meeting link without one', () => {
    const ics = eventCalendar({ ...ENTRY, location: { venue: VENUE, online: null } }, NOW);
    expect(ics).toContain('LOCATION:The Library\\, 1 High St\\, London\\, N1 1AA\\, GB\r\n');
    expect(ics).not.toContain('CONFERENCE');
    const named = eventCalendar(
      { ...ENTRY, location: { venue: { ...VENUE, address: null }, online: null } },
      NOW,
    );
    expect(named).toContain('LOCATION:The Library\r\n');
  });

  it('uses the meeting link as the location when there is no venue', () => {
    const ics = eventCalendar({ ...ENTRY, location: { venue: null, online: ONLINE } }, NOW);
    expect(ics).toContain('LOCATION:https://zoom.us/j/123\r\n');
    expect(ics).toContain('CONFERENCE;VALUE=URI:https://zoom.us/j/123\r\n');
  });

  it('writes no location line for a location with neither a venue nor a meeting link', () => {
    const ics = eventCalendar({ ...ENTRY, location: { venue: null, online: null } }, NOW);
    expect(ics).not.toContain('LOCATION');
    expect(ics).not.toContain('CONFERENCE');
  });

  it('writes no status for an event that is not canceled', () => {
    for (const status of ['draft', 'published'] as const) {
      expect(eventCalendar({ ...ENTRY, status }, NOW)).not.toContain('STATUS:');
    }
  });

  it('marks a canceled event cancelled, escapes text and folds long lines', () => {
    const canceled = {
      ...ENTRY,
      status: 'canceled' as const,
      title: `Q&A; part 1, back\\slash ${'x'.repeat(80)}`,
    };
    const ics = eventCalendar(canceled, NOW);
    expect(ics).toContain('STATUS:CANCELLED\r\n');
    expect(ics).toContain('SUMMARY:Q&A\\; part 1\\, back\\\\slash ');
    for (const line of ics.split('\r\n')) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    }
    expect(ics).toContain('\r\n x');
    expect(ics.replace(/\r\n /g, '')).toContain(
      `SUMMARY:Q&A\\; part 1\\, back\\\\slash ${'x'.repeat(80)}\r\n`,
    );
  });

  it('folds between characters, never inside one', () => {
    const title = `${'🎉'.repeat(25)} Café ${'漢字'.repeat(10)}`;
    const ics = eventCalendar({ ...ENTRY, title }, NOW);
    for (const line of ics.split('\r\n')) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
      expect(line).not.toMatch(
        /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/,
      );
    }
    expect(ics.replace(/\r\n /g, '')).toContain(`SUMMARY:${title}\r\n`);
  });
});
