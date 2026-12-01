import {
  AddEventAsset,
  AddEventAttendee,
  CreateEvent,
  EventAssetParams,
  EventAttendeeParams,
  EventDetail,
  EventIdParam,
  EventsPage,
  EventsQuery,
  PageQuery,
  RenameEventAsset,
  ReorderEventAssets,
  UpdateEvent,
} from '../../schemas/index.js';
import { defineTool, type Tool } from '../tool.js';

const RETURNS = 'Returns the event as get_event reads it afterwards.';

export const eventTools: Tool[] = [
  defineTool({
    name: 'list_events',
    title: 'List events',
    description:
      'Search and page through the events the caller sees: every event they hold events:read on, drafts and canceled ones included, the published and canceled events they attend, and published public events. Each row has the times, location, settings, attendee count, places left, the first 10 attendees and whether the caller attends. Filter by status, by a from and to date-time range the event overlaps, by when (upcoming or past) and by attending. Sort by startsAt (default) or title, with - in front for descending.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: EventsQuery,
    output: EventsPage,
    call: (input, { container, caller }) =>
      container.queries.content.listEvents(input, caller.actor),
  }),
  defineTool({
    name: 'get_event',
    title: 'Get event',
    description:
      'One event with its times, time zone, location, recording, settings (event type, capacity, notifications, replay), attendee count, places left, the first 10 attendees, whether the caller attends, and its attached files in order with download links. The location and files are withheld from a caller who neither attends nor holds events:read on it. Fails when the event does not exist or the caller does not see it.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: EventIdParam,
    output: EventDetail,
    call: ({ eventId }, { container, caller }) =>
      container.queries.content.getEvent(eventId, caller.actor),
  }),
  defineTool({
    name: 'create_event',
    title: 'Create event',
    description: `Create a draft event. Needs events:write on the org. startsAt and endsAt are date-times, timeZone an IANA name. Publish it with update_event. ${RETURNS}`,
    kind: 'write',
    idempotent: false,
    openWorld: false,
    input: CreateEvent,
    output: EventDetail,
    call: async (input, { container, caller }) => {
      const eventId = await container.content.createEvent(input, caller.actor);
      return container.queries.content.getEvent(eventId, caller.actor);
    },
  }),
  defineTool({
    name: 'update_event',
    title: 'Update event',
    description: `Change an event title, description, times, location, cover image, recording or settings, or publish and unpublish it with status. Needs events:write on the event. Fields left out stay as they are. A canceled event cannot change. ${RETURNS}`,
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: UpdateEvent.extend(EventIdParam.shape),
    output: EventDetail,
    call: async ({ eventId, ...patch }, { container, caller }) => {
      await container.content.updateEvent(eventId, patch, caller.actor);
      return container.queries.content.getEvent(eventId, caller.actor);
    },
  }),
  defineTool({
    name: 'cancel_event',
    title: 'Cancel event',
    description: `Cancel an event and tell its attendees. Needs events:write on the event. Canceling is final. ${RETURNS}`,
    kind: 'destructive',
    idempotent: false,
    openWorld: false,
    input: EventIdParam,
    output: EventDetail,
    call: async ({ eventId }, { container, caller }) => {
      await container.content.cancelEvent(eventId, caller.actor);
      return container.queries.content.getEvent(eventId, caller.actor);
    },
  }),
  defineTool({
    name: 'delete_event',
    title: 'Delete event',
    description:
      'Permanently delete an event. Needs events:delete on the event. The uploaded files are kept.',
    kind: 'destructive',
    idempotent: true,
    openWorld: false,
    input: EventIdParam,
    call: ({ eventId }, { container, caller }) =>
      container.content.deleteEvent(eventId, caller.actor),
  }),
  defineTool({
    name: 'list_event_attendees',
    title: 'List event attendees',
    description:
      'The people attending an event, directly or through a bundle, by grant date, each with how they got their place: self, manual, automation or bundle.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: PageQuery.extend(EventIdParam.shape),
    call: ({ eventId, ...page }, { container, caller }) =>
      container.reporting.admin.eventAttendees(eventId, page, caller.actor),
  }),
  defineTool({
    name: 'get_event_analytics',
    title: 'Get event analytics',
    description:
      'Attendance figures for one event: attendees now and by source, capacity, revoked grants, and grants over time before the start.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: EventIdParam,
    call: ({ eventId }, { container, caller }) =>
      container.reporting.admin.eventAnalytics(eventId, caller.actor),
  }),
  defineTool({
    name: 'add_event_attendee',
    title: 'Add event attendee',
    description:
      'Grant an event to a person (orgUserId) so they attend it. The event must be published, not ended and not full. Adding someone who already attends changes nothing.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: AddEventAttendee.extend(EventIdParam.shape),
    call: ({ eventId, orgUserId }, { container, caller }) =>
      container.entitlements.grant(
        { orgUserId, contentId: eventId, contentType: 'event', expiresAt: null },
        caller.actor,
      ),
  }),
  defineTool({
    name: 'remove_event_attendee',
    title: 'Remove event attendee',
    description:
      "Revoke a person's direct grant to an event. Someone who attends only through a bundle keeps attending.",
    kind: 'destructive',
    idempotent: false,
    openWorld: false,
    input: EventAttendeeParams,
    call: ({ eventId, orgUserId }, { container, caller }) =>
      container.entitlements.revoke(
        { orgUserId, contentId: eventId, contentType: 'event' },
        caller.actor,
      ),
  }),
  defineTool({
    name: 'add_event_file',
    title: 'Add file to event',
    description: `Attach an uploaded file to the end of an event. Needs events:write on the event. Find file ids with list_media. The files of an event are on get_event. ${RETURNS}`,
    kind: 'write',
    idempotent: false,
    openWorld: false,
    input: AddEventAsset.extend(EventIdParam.shape),
    output: EventDetail,
    call: async ({ eventId, ...file }, { container, caller }) => {
      await container.content.addEventAsset(eventId, file, caller.actor);
      return container.queries.content.getEvent(eventId, caller.actor);
    },
  }),
  defineTool({
    name: 'rename_event_file',
    title: 'Rename event file',
    description: `Set the name a file shows under in an event. Needs events:write on the event. null shows the file name. ${RETURNS}`,
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: RenameEventAsset.extend(EventAssetParams.shape),
    output: EventDetail,
    call: async ({ eventId, assetId, displayName }, { container, caller }) => {
      await container.content.renameEventAsset(eventId, assetId, displayName, caller.actor);
      return container.queries.content.getEvent(eventId, caller.actor);
    },
  }),
  defineTool({
    name: 'reorder_event_files',
    title: 'Reorder event files',
    description: `Set the file order of an event. Needs events:write on the event. Pass the assetId of every file attached to the event in the new order. ${RETURNS}`,
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: ReorderEventAssets.extend(EventIdParam.shape),
    output: EventDetail,
    call: async ({ eventId, assetIds }, { container, caller }) => {
      await container.content.reorderEventAssets(eventId, assetIds, caller.actor);
      return container.queries.content.getEvent(eventId, caller.actor);
    },
  }),
  defineTool({
    name: 'remove_event_file',
    title: 'Remove file from event',
    description: `Take a file off an event. Needs events:write on the event. The uploaded file itself is kept. ${RETURNS}`,
    kind: 'destructive',
    idempotent: true,
    openWorld: false,
    input: EventAssetParams,
    output: EventDetail,
    call: async ({ eventId, assetId }, { container, caller }) => {
      await container.content.removeEventAsset(eventId, assetId, caller.actor);
      return container.queries.content.getEvent(eventId, caller.actor);
    },
  }),
];
