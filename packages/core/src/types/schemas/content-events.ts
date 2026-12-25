import { z } from 'zod';
import {
  eventAttendeeFaceSchema,
  eventFileSchema,
  eventLocationSchema,
  eventRecordingSchema,
  eventSchema,
  eventSettingsSchema,
  eventSortSchema,
  eventStatusSchema,
} from './content.js';
import { idSchema } from './shared.js';

export const eventListItemSchema = eventSchema
  .omit({ location: true, recording: true, settings: true })
  .extend({
    description: z.string().describe('Markdown'),
    thumbnailAssetId: idSchema.nullable().describe('The cover image; null when none is set'),
    thumbnailUrl: z
      .string()
      .nullable()
      .describe(
        'Where the cover image is served. A public URL for a published or canceled event, a signed link that expires for a draft. Null when no cover is set',
      ),
    status: eventStatusSchema.describe(
      '`draft`: only holders of `events:read` on it see it. `published`: open for attendees. `canceled`: final. An event that has ended keeps its status; compare `endsAt` with the current time',
    ),
    timeZone: z.string().describe('The IANA time zone the times were set in'),
    location: eventLocationSchema.describe(
      'The venue and the online meeting, returned to every caller who sees the event',
    ),
    recording: eventRecordingSchema
      .nullable()
      .describe(
        'The recording, returned to every caller who sees the event. Null when no recording is set',
      ),
    settings: eventSettingsSchema,
    attendeeCount: z
      .number()
      .int()
      .min(0)
      .describe('The people an active grant opens the event to, directly or through a bundle'),
    placesLeft: z
      .number()
      .int()
      .min(0)
      .nullable()
      .describe('`settings.capacity` less `attendeeCount`, never below 0. Null without a capacity'),
    attendees: z
      .array(eventAttendeeFaceSchema)
      .describe('The first 10 attendees by grant date, for showing their photos'),
    attending: z
      .boolean()
      .describe(
        'Whether an active grant opens the event to the caller, directly or through a bundle',
      ),
  })
  .strict();
export type EventListItem = z.output<typeof eventListItemSchema>;

export const eventDetailSchema = eventListItemSchema
  .extend({
    files: z
      .array(eventFileSchema)
      .describe(
        'The attached files in order, each with a signed download link that expires, returned to every caller who sees the event. Leaves out a file that is not `ready` and a video whose link could not be signed. Empty when the event has no files',
      ),
  })
  .strict();
export type EventDetail = z.output<typeof eventDetailSchema>;

export const eventWhenSchema = z.enum(['upcoming', 'past']);
export type EventWhen = z.infer<typeof eventWhenSchema>;

export const eventsQuerySchema = z
  .object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    search: z.string().optional(),
    sort: eventSortSchema.optional(),
    status: z.array(eventStatusSchema).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    when: z.array(eventWhenSchema).optional(),
    attending: z.boolean().optional(),
    permitted: z.boolean().optional(),
  })
  .strict();
export type EventsQuery = z.infer<typeof eventsQuerySchema>;

export const eventCalendarEntrySchema = eventListItemSchema
  .pick({ id: true, title: true, status: true, startsAt: true, endsAt: true, location: true })
  .extend({
    appDomain: z
      .string()
      .nullable()
      .describe(
        "The domain of the organization's app that serves communities and events. Null when it has none",
      ),
  })
  .strict();
export type EventCalendarEntry = z.output<typeof eventCalendarEntrySchema>;
