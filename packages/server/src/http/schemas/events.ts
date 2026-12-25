import { z } from 'zod';
import type { EventAttendeesQuery as DomainEventAttendeesQuery } from '@headless-lms/core/types';
import {
  addEventAssetInputSchema,
  eventAnalyticsSchema,
  eventAttendeeSchema,
  eventDetailSchema,
  eventListItemSchema,
  eventLocationSchema,
  eventRecordingSchema,
  eventSettingsSchema,
  eventSortSchema,
  eventStatusSchema,
  eventWhenSchema,
  idSchema,
  reorderEventAssetsInputSchema,
  timeZoneSchema,
} from '@headless-lms/core/schemas';
import type { EventsQuery as DomainEventsQuery } from '@headless-lms/core/types';
import {
  DateTimeInput,
  ListQuery,
  PageQuery,
  manyOf,
  paginated,
  queryBoolean,
  type Matches,
} from './shared.js';

export const EventStatus = eventStatusSchema;
export type EventStatus = z.infer<typeof EventStatus>;

export const EventListItem = eventListItemSchema;
export type EventListItem = z.infer<typeof EventListItem>;

export const EventDetail = eventDetailSchema;
export type EventDetail = z.infer<typeof EventDetail>;

const EventTitle = z.string().trim().min(1).max(120);
const EventDescription = z.string().max(5_000).describe('Markdown');

export const CreateEvent = z
  .object({
    title: EventTitle,
    description: EventDescription.default(''),
    startsAt: DateTimeInput,
    endsAt: DateTimeInput.describe('After `startsAt`'),
    timeZone: timeZoneSchema,
    location: eventLocationSchema
      .optional()
      .describe('A venue, a meeting link, both, or neither yet. Default: neither'),
    settings: eventSettingsSchema
      .partial()
      .optional()
      .describe('Any field left out takes its default'),
  })
  .strict();
export type CreateEvent = z.infer<typeof CreateEvent>;

export const UpdateEvent = z
  .object({
    title: EventTitle.optional(),
    description: EventDescription.optional(),
    startsAt: DateTimeInput.optional(),
    endsAt: DateTimeInput.optional().describe('After `startsAt`'),
    timeZone: timeZoneSchema.optional(),
    location: eventLocationSchema.optional(),
    thumbnailAssetId: idSchema.nullable().optional().describe('The cover image; null clears it'),
    recording: eventRecordingSchema.nullable().optional().describe('Null clears it'),
    status: EventStatus.extract(['draft', 'published'])
      .optional()
      .describe('`published` publishes the event, `draft` unpublishes it'),
    settings: eventSettingsSchema.partial().optional().describe('Fields left out keep their value'),
  })
  .strict();
export type UpdateEvent = z.infer<typeof UpdateEvent>;

export const EventsQuery = ListQuery.extend({
  search: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe('Keeps events whose title contains this text, ignoring case.'),
  sort: eventSortSchema
    .optional()
    .describe(
      'Sort key, with `-` in front for descending; `startsAt` when absent. `startsAt`: the start time, earliest first. `title`: the title.',
    ),
  status: manyOf(EventStatus)
    .optional()
    .describe(
      'Keeps events with one of these statuses. Repeat the parameter or separate the values with commas. A draft is only ever returned to a caller who holds `events:read` on it.',
    ),
  from: DateTimeInput.optional().describe('Keeps events that end after this time.'),
  to: DateTimeInput.optional().describe('Keeps events that start before this time.'),
  when: manyOf(eventWhenSchema)
    .optional()
    .describe(
      '`upcoming` keeps events that have not ended yet, `past` those that have. Repeat the parameter or separate the values with commas; both when absent.',
    ),
  attending: queryBoolean()
    .optional()
    .describe(
      '`true` keeps the events an active grant opens to the caller, `false` the ones none does.',
    ),
  permitted: queryBoolean()
    .optional()
    .describe(
      '`true` keeps the events the caller holds `events:read` on. `false` keeps the ones the caller sees only because they attend or the event is published and public.',
    ),
});
export type EventsQuery = z.infer<typeof EventsQuery>;
type _EventsQueryMatches = Matches<DomainEventsQuery, EventsQuery>;

export const EventsPage = paginated(EventListItem);
export type EventsPage = z.infer<typeof EventsPage>;

export const AddEventAsset = addEventAssetInputSchema
  .extend({
    assetId: idSchema.describe('A ready file of the media library.'),
    displayName: z
      .string()
      .optional()
      .describe('The name the file shows under in the event. The filename when left out.'),
  })
  .strict();
export type AddEventAsset = z.infer<typeof AddEventAsset>;

export const RenameEventAsset = z
  .object({
    displayName: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .nullable()
      .describe('The name the file shows under in the event. Null shows the filename.'),
  })
  .strict();
export type RenameEventAsset = z.infer<typeof RenameEventAsset>;

export const ReorderEventAssets = reorderEventAssetsInputSchema
  .extend({
    assetIds: z
      .array(idSchema)
      .max(500)
      .describe('The `assetId` of every file attached to the event, once each, in the new order.'),
  })
  .strict();
export type ReorderEventAssets = z.infer<typeof ReorderEventAssets>;

export const EventIdParam = z.object({ eventId: z.string().describe('The event id.') });
export type EventIdParam = z.infer<typeof EventIdParam>;

export const EventAssetParams = z.object({
  eventId: z.string().describe('The event id.'),
  assetId: z.string().describe('The asset id.'),
});
export type EventAssetParams = z.infer<typeof EventAssetParams>;

export const EventAttendee = eventAttendeeSchema;
export type EventAttendee = z.infer<typeof EventAttendee>;

export const EventAttendeesQuery = PageQuery;
type _EventAttendeesQueryMatches = Matches<
  DomainEventAttendeesQuery,
  z.infer<typeof EventAttendeesQuery>
>;

export const EventAttendeesPage = paginated(EventAttendee);
export type EventAttendeesPage = z.infer<typeof EventAttendeesPage>;

export const EventAnalytics = eventAnalyticsSchema;
export type EventAnalytics = z.infer<typeof EventAnalytics>;
