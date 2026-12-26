import { contentEvents, type Event } from '../../../content/index.js';
import type { DomainEvent } from '../../../shared/ports.js';
import type { RecipientList } from '../../../types/index.js';
import type { NotificationReads, RecipientRule } from '../../ports.js';
import { previousStatusOf } from '../../community-mail.js';
import { accessGranted, communityWelcome } from './access.js';
import { eventBase, eventDisplay } from './events.js';
import { actorOr, eventAt, listOf, Reasons, recipientsOf, type Recipient } from './recipients.js';

const activityPublished: RecipientRule = async (event, reads) => {
  const parsed = contentEvents.activityPublished.safeParse(event);
  if (!parsed.success) {
    return [];
  }
  const { activityId, courseId } = parsed.data.data;
  const orgId = event.orgId;
  const activity = await reads.activity(orgId, activityId);
  if (!activity) {
    return [];
  }
  return listOf(
    {
      type: 'course.activity_added',
      scope: 'org',
      actorId: actorOr(event, null),
      communityId: null,
      spaceId: null,
      subject: { type: 'activity', id: activityId },
      parent: { type: 'course', id: courseId },
      display: {
        courseTitle: activity.courseTitle,
        moduleTitle: activity.moduleTitle,
        activityTitle: activity.title,
      },
    },
    await recipientsOf(
      reads,
      orgId,
      new Reasons().add(await reads.courseMembers(orgId, courseId), 'course_member'),
      { exclude: [actorOr(event, null)], at: eventAt(event) },
    ),
  );
};

function unpublishedAtOf(event: DomainEvent): Date | null {
  const value = metadataText(event, 'unpublishedAt');
  return value === undefined ? null : new Date(value);
}

async function welcomeTo(
  reads: NotificationReads,
  orgId: string,
  community: { id: string; title: string },
  actorId: string | null,
  recipients: Recipient[],
): Promise<RecipientList[]> {
  const open = await reads.openSpaceNamesAmong(
    orgId,
    community.id,
    recipients.map((recipient) => recipient.orgUserId),
  );
  const groups = new Map<string, { spaceNames: string[]; recipients: Recipient[] }>();
  for (const recipient of recipients) {
    const spaceNames = open[recipient.orgUserId] ?? [];
    const key = JSON.stringify(spaceNames);
    const group = groups.get(key) ?? { spaceNames, recipients: [] };
    group.recipients.push(recipient);
    groups.set(key, group);
  }
  return [...groups.values()].flatMap((group) =>
    listOf(
      communityWelcome(community.id, community.title, group.spaceNames, actorId),
      group.recipients,
    ),
  );
}

const itemUpdated: RecipientRule = async (event, reads) => {
  const parsed =
    event.type === 'content.course.updated'
      ? contentEvents.courseUpdated.safeParse(event)
      : event.type === 'content.download.updated'
        ? contentEvents.downloadUpdated.safeParse(event)
        : contentEvents.communityUpdated.safeParse(event);
  if (!parsed.success) {
    return [];
  }
  const item = parsed.data.data;
  if (item.status !== 'published' || previousStatusOf(event) !== 'draft') {
    return [];
  }
  const orgId = event.orgId;
  const actor = actorOr(event, null);
  const holders = await reads.contentHolders(orgId, item.id);
  const told = new Set(await reads.toldOfAccess(orgId, item.id, holders, unpublishedAtOf(event)));
  const recipients = await recipientsOf(
    reads,
    orgId,
    new Reasons().add(
      holders.filter((orgUserId) => !told.has(orgUserId)),
      'subject',
    ),
    { exclude: [actor], at: eventAt(event) },
  );
  if (recipients.length === 0) {
    return [];
  }
  return item.type === 'community'
    ? welcomeTo(reads, orgId, item, actor, recipients)
    : listOf(
        accessGranted({ type: item.type, id: item.id }, item.title, item.type, actor),
        recipients,
      );
};

const LEAD_TEXT = { '1d': '1 day', '1h': '1 hour' } as const;

function metadataText(event: DomainEvent, key: string): string | undefined {
  const value = event.metadata?.[key];
  return typeof value === 'string' ? value : undefined;
}

function whatChanged(
  event: DomainEvent,
  next: Event,
): 'time' | 'location' | 'time_and_location' | null {
  const time =
    metadataText(event, 'previousStartsAt') !== next.startsAt.toISOString() ||
    metadataText(event, 'previousEndsAt') !== next.endsAt.toISOString();
  const location = event.metadata?.locationChanged === true;
  if (time && location) {
    return 'time_and_location';
  }
  return time ? 'time' : location ? 'location' : null;
}

async function toAttendees(
  reads: NotificationReads,
  domainEvent: DomainEvent,
  event: Event,
  type: string,
  actorId: string | null,
  display: Record<string, string>,
) {
  return listOf(
    { ...eventBase(type, event, actorId), display },
    await recipientsOf(
      reads,
      domainEvent.orgId,
      new Reasons().add(await reads.eventAttendees(domainEvent.orgId, event.id), 'event_member'),
      { exclude: [actorId], at: eventAt(domainEvent) },
    ),
  );
}

const eventUpdated: RecipientRule = async (domainEvent, reads) => {
  const parsed = contentEvents.eventUpdated.safeParse(domainEvent);
  if (!parsed.success) {
    return [];
  }
  const next = parsed.data.data;
  const event = await reads.event(domainEvent.orgId, next.id);
  if (!event?.settings.notifications) {
    return [];
  }
  const actor = actorOr(domainEvent, null);
  const previousStatus = previousStatusOf(domainEvent);
  if (next.status === 'canceled' && previousStatus !== 'canceled') {
    return toAttendees(reads, domainEvent, event, 'event.canceled', actor, eventDisplay(next));
  }
  if (
    previousStatus !== 'published' ||
    next.status !== 'published' ||
    next.endsAt.getTime() <= eventAt(domainEvent).getTime()
  ) {
    return [];
  }
  const changed = whatChanged(domainEvent, next);
  if (!changed) {
    return [];
  }
  return toAttendees(reads, domainEvent, event, 'event.changed', actor, {
    ...eventDisplay(next),
    changed,
  });
};

const eventStartingSoon: RecipientRule = async (domainEvent, reads) => {
  const parsed = contentEvents.eventStartingSoon.safeParse(domainEvent);
  if (!parsed.success) {
    return [];
  }
  const { eventId, lead } = parsed.data.data;
  const event = await reads.event(domainEvent.orgId, eventId);
  if (!event?.settings.notifications || event.status !== 'published') {
    return [];
  }
  return toAttendees(reads, domainEvent, event, 'event.starting_soon', null, {
    ...eventDisplay(event),
    leadText: LEAD_TEXT[lead],
  });
};

export const CONTENT_RULES: Record<string, RecipientRule> = {
  'content.course.activity.published': activityPublished,
  'content.course.updated': itemUpdated,
  'content.download.updated': itemUpdated,
  'content.community.updated': itemUpdated,
  'content.event.updated': eventUpdated,
  'content.event.starting_soon': eventStartingSoon,
};
