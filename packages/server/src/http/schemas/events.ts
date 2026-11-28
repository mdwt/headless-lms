import { z } from 'zod';
import {
  addEventAssetInputSchema,
  eventAnalyticsSchema,
  eventAttendeeSchema,
  eventFileSchema,
  eventLocationSchema,
  eventRecordingSchema,
  eventSettingsSchema,
  eventSortSchema,
  eventStatusSchema,
  eventViewSchema,
  idSchema,
  memberEventSchema,
  memberEventSummarySchema,
  reorderEventAssetsInputSchema,
  timeZoneSchema,
} from '@headless-lms/core/schemas';
import {
  EVENT_ATTENDEE_SORTS,
  type AdminEventAttendee as DomainAdminEventAttendee,
} from '@headless-lms/core/reporting/admin';
import { MEMBER_EVENT_ATTENDEE_SORTS } from '@headless-lms/core/reporting/member';
import {
  anyOf,
  DateTimeInput,
  ListQuery,
  OrgUserProfileSchema,
  paginated,
  sortSchema,
  type Matches,
} from './shared.js';

export const EventStatus = eventStatusSchema;
export type EventStatus = z.infer<typeof EventStatus>;

export const Event = eventViewSchema;
export type Event = z.infer<typeof Event>;

export const EventFile = eventFileSchema;
export type EventFile = z.infer<typeof EventFile>;
export const EventFilesPage = paginated(EventFile);

const EventTitle = z.string().trim().min(1).max(120);
const EventDescription = z.string().max(5_000).describe('Markdown');

export const CreateEvent = z.object({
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
});
export type CreateEvent = z.infer<typeof CreateEvent>;

export const UpdateEvent = z.object({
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
});
export type UpdateEvent = z.infer<typeof UpdateEvent>;

export const EventsQuery = ListQuery.extend({
  status: anyOf(EventStatus)
    .optional()
    .describe('Repeat the parameter for several, e.g. `status=draft&status=published`'),
  from: DateTimeInput.optional().describe('Events that end after this time'),
  to: DateTimeInput.optional().describe('Events that start before this time'),
  sort: eventSortSchema.optional().describe('Default `startsAt`'),
});
export type EventsQuery = z.infer<typeof EventsQuery>;

export const EventsPage = paginated(Event);
export type EventsPage = z.infer<typeof EventsPage>;

export const AddEventAsset = addEventAssetInputSchema;
export type AddEventAsset = z.infer<typeof AddEventAsset>;

export const RenameEventAsset = z.object({
  displayName: z.string().trim().min(1).max(255).nullable(),
});
export type RenameEventAsset = z.infer<typeof RenameEventAsset>;

export const ReorderEventAssets = reorderEventAssetsInputSchema;
export type ReorderEventAssets = z.infer<typeof ReorderEventAssets>;

export const EventIdParam = z.object({ eventId: z.string() });
export type EventIdParam = z.infer<typeof EventIdParam>;

export const EventAssetParams = z.object({
  eventId: z.string(),
  assetId: z.string(),
});
export type EventAssetParams = z.infer<typeof EventAssetParams>;

export const AddEventAttendee = z.object({ orgUserId: idSchema });
export type AddEventAttendee = z.infer<typeof AddEventAttendee>;

export const EventAttendeeParams = z.object({
  eventId: z.string(),
  orgUserId: z.string(),
});
export type EventAttendeeParams = z.infer<typeof EventAttendeeParams>;

export const MemberEvent = memberEventSchema;
export type MemberEvent = z.infer<typeof MemberEvent>;

export const MemberEventsQuery = ListQuery.extend({
  sort: eventSortSchema
    .optional()
    .describe(
      'Default `startsAt` for upcoming events and `-startsAt` for past ones. Ties break on id in the same direction.',
    ),
  when: z
    .enum(['upcoming', 'past'])
    .optional()
    .describe('`upcoming` (default): not yet ended, soonest first. `past`: ended, latest first'),
  attending: z.stringbool().optional().describe('`true`: only the events the caller attends'),
});
export type MemberEventsQuery = z.infer<typeof MemberEventsQuery>;

export const MemberEventSummary = memberEventSummarySchema;
export type MemberEventSummary = z.infer<typeof MemberEventSummary>;

export const MemberEventsPage = paginated(MemberEventSummary);
export type MemberEventsPage = z.infer<typeof MemberEventsPage>;

export const EventAttendee = eventAttendeeSchema;
export type EventAttendee = z.infer<typeof EventAttendee>;

export const EventAttendeesPage = paginated(EventAttendee);
export type EventAttendeesPage = z.infer<typeof EventAttendeesPage>;

export const AdminEventAttendee = z.object({
  person: OrgUserProfileSchema,
  source: eventAttendeeSchema.shape.source,
  grantedAt: z.coerce.date(),
});
export type AdminEventAttendee = z.infer<typeof AdminEventAttendee>;
type _AdminEventAttendeeMatches = Matches<
  DomainAdminEventAttendee,
  z.output<typeof AdminEventAttendee>
> &
  Matches<z.output<typeof AdminEventAttendee>, DomainAdminEventAttendee>;

export const AdminEventAttendeesPage = paginated(AdminEventAttendee);
export type AdminEventAttendeesPage = z.infer<typeof AdminEventAttendeesPage>;

export const EventAttendeesQuery = ListQuery.extend({
  sort: sortSchema(EVENT_ATTENDEE_SORTS)
    .optional()
    .describe(
      'Sort field, `-` for descending. Defaults to `grantedAt`. People without a name sort last.',
    ),
});
export type EventAttendeesQuery = z.infer<typeof EventAttendeesQuery>;

export const MemberEventAttendeesQuery = ListQuery.extend({
  sort: sortSchema(MEMBER_EVENT_ATTENDEE_SORTS)
    .optional()
    .describe(
      'Sort field, `-` for descending. Defaults to `grantedAt`. People without a name sort last.',
    ),
});
export type MemberEventAttendeesQuery = z.infer<typeof MemberEventAttendeesQuery>;

export const EventAnalytics = eventAnalyticsSchema;
export type EventAnalytics = z.infer<typeof EventAnalytics>;
