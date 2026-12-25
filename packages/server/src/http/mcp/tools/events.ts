import {
  AddEventAsset,
  CreateEvent,
  EventAnalytics,
  EventAssetParams,
  EventAttendeesPage,
  EventAttendeesQuery,
  EventDetail,
  EventIdParam,
  EventsPage,
  EventsQuery,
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
      'Search and page through the events the caller sees: every event they hold events:read on, drafts and canceled ones included, the published and canceled events they attend, and published public events. Each row has the times, location, settings, attendee count, places left, the first 10 attendees and whether the caller attends. Search the title; filter by status, by a from and to date-time range the event overlaps, by when (upcoming or past), by attending and by permitted (true keeps the events the caller holds events:read on). Sort by startsAt (default) or title, with - in front for descending.',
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
      'One event with its times, time zone, location, recording, settings (event type, capacity, notifications, replay), attendee count, places left, the first 10 attendees, whether the caller attends, and its attached files in order with download links. Every caller who sees the event gets its location, recording and files. Fails when the event does not exist or the caller does not see it.',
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
      'Page through the people who can open an event now, through a grant to it or to a bundle that holds it, by grant date. Each attendee comes with their name, email, photo, grant date and source: self, automation or manual from the grant to the event itself, bundle for someone who attends only through a bundle. Add an attendee with grant_entitlement and remove one with revoke_entitlement. Needs events:read on the event.',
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
    name: 'add_event_asset',
    title: 'Add file to event',
    description: `Attach an uploaded file to the end of an event. Needs events:write on the event. Find file ids with list_assets, with downloadable: true for the files an event can use. A video with no file to save is refused with a conflict: it must be uploaded for this event. The files of an event are on get_event. ${RETURNS}`,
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
    name: 'rename_event_asset',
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
    name: 'reorder_event_assets',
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
    name: 'remove_event_asset',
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
