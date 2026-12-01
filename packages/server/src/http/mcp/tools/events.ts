import {
  AddEventAsset,
  CreateEvent,
  EventAnalytics,
  EventAssetParams,
  EventAttendeesPage,
  EventAttendeesQuery,
  EventIdParam,
  EventsQuery,
  RenameEventAsset,
  ReorderEventAssets,
  UpdateEvent,
} from '../../schemas/index.js';
import { defineTool, type Tool } from '../tool.js';

export const eventTools: Tool[] = [
  defineTool({
    name: 'list_events',
    title: 'List events',
    description:
      'Search and page through events: live sessions at a set time, drafts and canceled ones included. Filter by status, or by a from and to date-time range the event overlaps.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: EventsQuery,
    call: (input, { container, caller }) => container.content.listEvents(input, caller.actor),
  }),
  defineTool({
    name: 'get_event',
    title: 'Get event',
    description:
      'One event with its times, time zone, location, recording and settings: event type, capacity, notifications and replay.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: EventIdParam,
    call: ({ eventId }, { container, caller }) => container.content.getEvent(eventId, caller.actor),
  }),
  defineTool({
    name: 'create_event',
    title: 'Create event',
    description:
      'Create a draft event. startsAt and endsAt are date-times, timeZone an IANA name. Publish it with update_event.',
    kind: 'write',
    idempotent: false,
    openWorld: false,
    input: CreateEvent,
    call: (input, { container, caller }) => container.content.createEvent(input, caller.actor),
  }),
  defineTool({
    name: 'update_event',
    title: 'Update event',
    description:
      'Change an event title, description, times, location, cover image, recording or settings, or publish and unpublish it with status. Fields left out stay as they are. A canceled event cannot change.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: UpdateEvent.extend(EventIdParam.shape),
    call: ({ eventId, ...patch }, { container, caller }) =>
      container.content.updateEvent(eventId, patch, caller.actor),
  }),
  defineTool({
    name: 'cancel_event',
    title: 'Cancel event',
    description: 'Cancel an event and tell its attendees. Canceling is final.',
    kind: 'destructive',
    idempotent: false,
    openWorld: false,
    input: EventIdParam,
    call: ({ eventId }, { container, caller }) =>
      container.content.cancelEvent(eventId, caller.actor),
  }),
  defineTool({
    name: 'delete_event',
    title: 'Delete event',
    description: 'Permanently delete an event. The uploaded files are kept.',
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
      'Page through the people who can open an event now, through a grant to it or to a bundle that holds it, by grant date. Each attendee comes with their name, photo, grant date and source: self, automation or manual from the grant to the event itself, bundle for someone who attends only through a bundle. Add an attendee with grant_access and remove one with revoke_access. Needs events:read on the event.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: EventAttendeesQuery.extend(EventIdParam.shape),
    output: EventAttendeesPage,
    call: ({ eventId, ...page }, { container, caller }) =>
      container.queries.entitlements.listEventAttendees(eventId, page, caller.actor),
  }),
  defineTool({
    name: 'get_event_analytics',
    title: 'Get event analytics',
    description:
      'Attendance figures for one event: the people who can open it now through a grant to it or to a bundle that holds it, the same people by source (self, manual, automation, bundle), the revoked grants to the event itself, and the active grants to the event itself made before it starts, per UTC day. The capacity is on the event. Needs events:read on the event.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: EventIdParam,
    output: EventAnalytics,
    call: ({ eventId }, { container, caller }) =>
      container.queries.entitlements.getEventAnalytics(eventId, caller.actor),
  }),
  defineTool({
    name: 'list_event_files',
    title: 'List event files',
    description: 'The files attached to an event, in order, with their display names.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: EventIdParam,
    call: ({ eventId }, { container, caller }) =>
      container.content.listEventAssets(eventId, caller.actor),
  }),
  defineTool({
    name: 'add_event_file',
    title: 'Add file to event',
    description: 'Attach an uploaded file to the end of an event. Find file ids with list_media.',
    kind: 'write',
    idempotent: false,
    openWorld: false,
    input: AddEventAsset.extend(EventIdParam.shape),
    call: ({ eventId, ...file }, { container, caller }) =>
      container.content.addEventAsset(eventId, file, caller.actor),
  }),
  defineTool({
    name: 'rename_event_file',
    title: 'Rename event file',
    description: 'Set the name a file shows under in an event. null shows the file name.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: RenameEventAsset.extend(EventAssetParams.shape),
    call: ({ eventId, assetId, displayName }, { container, caller }) =>
      container.content.renameEventAsset(eventId, assetId, displayName, caller.actor),
  }),
  defineTool({
    name: 'reorder_event_files',
    title: 'Reorder event files',
    description:
      'Set the file order of an event. Pass every file id attached to the event in the new order.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: ReorderEventAssets.extend(EventIdParam.shape),
    call: ({ eventId, assetIds }, { container, caller }) =>
      container.content.reorderEventAssets(eventId, assetIds, caller.actor),
  }),
  defineTool({
    name: 'remove_event_file',
    title: 'Remove file from event',
    description: 'Take a file off an event. The uploaded file itself is kept.',
    kind: 'destructive',
    idempotent: true,
    openWorld: false,
    input: EventAssetParams,
    call: ({ eventId, assetId }, { container, caller }) =>
      container.content.removeEventAsset(eventId, assetId, caller.actor),
  }),
];
