// AutomationDispatch/Executor/Engine and the WebhookSender contract are owned
// by @headless-lms/core/types and re-exported here so every adapter
// implementation shares one definition.
import type { Automation, AutomationKind, AutomationRun, WebhookSecret } from './model.js';
import type {
  AvailableActions,
  AvailableTriggers,
  CreateAutomationInput,
  CreateWebhookInput,
  UpdateAutomationInput,
  UpdateWebhookInput,
} from './types.js';
import type { CredentialStore, DomainEvent, OutboxAppender, UnitOfWork } from '../shared/ports.js';
import type {
  Delivery,
  NotificationCategory,
  NotificationFilter,
  RecipientList,
  ScheduledAutomation,
  StoredNotification,
  SubjectRef,
} from '../types/index.js';
import type { CommunityMailReads } from './community-mail.js';
import type { Actor } from '../shared/actor.js';
import type { Event } from '../content/index.js';
import type { MemberActor } from '../identity/index.js';

export type {
  AutomationDispatch,
  AutomationExecutor,
  AutomationEngine,
  DeliveryDispatch,
  DeliveryExecutor,
  WebhookRequest,
  WebhookResponse,
  WebhookSender,
} from '../types/index.js';

export type NewAutomation = CreateAutomationInput & {
  kind: AutomationKind;
};

export interface NotificationCategories {
  listFor(orgId: string, communityId: string | null): Promise<NotificationCategory[]>;
}

export interface NotificationReads extends Omit<CommunityMailReads, 'recentMessageRecipients'> {
  threadParticipants(orgId: string, item: SubjectRef): Promise<string[]>;
  mutedAmong(orgId: string, item: SubjectRef, orgUserIds: string[], at: Date): Promise<string[]>;
  communityMembers(orgId: string, communityId: string): Promise<string[]>;
  switchedOn(
    orgId: string,
    communityId: string,
    category: string,
    spaceId: string | null,
  ): Promise<string[]>;
  courseMembers(orgId: string, courseId: string): Promise<string[]>;
  contentHolders(orgId: string, contentId: string): Promise<string[]>;
  publishedAmong(orgId: string, contentIds: string[]): Promise<string[]>;
  openSpaceNamesAmong(
    orgId: string,
    communityId: string,
    orgUserIds: string[],
  ): Promise<Record<string, string[]>>;
  toldOfAccess(
    orgId: string,
    contentId: string,
    orgUserIds: string[],
    unpublishedAt: Date | null,
  ): Promise<string[]>;
  event(orgId: string, eventId: string): Promise<Event | null>;
  eventAttendees(orgId: string, eventId: string): Promise<string[]>;
  contentLostBy(
    orgId: string,
    grant: { orgUserId: string; contentId: string | null; bundleId: string | null },
  ): Promise<string[]>;
  activity(
    orgId: string,
    activityId: string,
  ): Promise<{ title: string; moduleTitle: string; courseId: string; courseTitle: string } | null>;
  userIdsOf(orgId: string, orgUserIds: string[]): Promise<Record<string, string>>;
  message(
    orgId: string,
    messageId: string,
  ): Promise<{ orgUserId: string | null; chatId: string; body: string } | null>;
  postsPublished(
    orgId: string,
    communityId: string,
    from: Date,
    to: Date,
  ): Promise<
    {
      postId: string;
      spaceId: string;
      title: string;
      authorId: string | null;
      authorName: string;
      spaceName: string;
      commentCount: number;
    }[]
  >;
  unreadInChat(
    orgId: string,
    chatId: string,
    orgUserId: string,
  ): Promise<{
    count: number;
    latest: { messageId: string; senderOrgUserId: string | null; body: string } | null;
  }>;
}

export type RecipientRule = (
  event: DomainEvent,
  reads: NotificationReads,
) => Promise<RecipientList[]>;

export interface ChatDebounce {
  arm(orgId: string, list: RecipientList, occurredAt: Date): Promise<void>;
  mentioned(orgId: string, userId: string, chatId: string): Promise<void>;
}

export interface NewNotification extends Omit<StoredNotification, 'orgId'> {
  sourceEventId: string | null;
  inApp: boolean;
}

export interface NewDelivery {
  id: string;
  notificationId: string;
  channel: string;
}

export interface NotificationsService {
  markRead(notificationId: string, actor: MemberActor): Promise<void>;
  markAllRead(filter: NotificationFilter, actor: MemberActor): Promise<{ marked: number }>;
}

export interface CreatedWebhookSecret {
  id: string;
  secret: string;
}

/** A run row before persistence assigns its id and event_id. */
export type NewAutomationRun = Omit<AutomationRun, 'id' | 'eventId'>;

// Inbound port (use cases the service exposes).
export interface AutomationsService {
  /** Dispatches a run per enabled automation the event matches, then runs the notification process; throws only when the notification process fails, so the outbox redelivers. */
  handle(event: DomainEvent): Promise<void>;
  /** Built-in action types plus every loaded integration's declared actions. */
  availableActions(actor: Actor): AvailableActions;
  /** The domain event types an automation may react to. */
  availableTriggers(actor: Actor): AvailableTriggers;
  create(input: CreateAutomationInput, actor: Actor): Promise<Automation>;
  update(id: string, input: UpdateAutomationInput, actor: Actor): Promise<Automation>;
  delete(id: string, actor: Actor): Promise<void>;
  rerun(runId: string, actor: Actor): Promise<AutomationRun>;
  createWebhook(input: CreateWebhookInput, actor: Actor): Promise<CreatedWebhookSecret>;
  updateWebhook(id: string, input: UpdateWebhookInput, actor: Actor): Promise<void>;
  deleteWebhook(id: string, actor: Actor): Promise<void>;
  revealWebhookSecret(id: string, actor: Actor): Promise<WebhookSecret>;
  rotateWebhookSecret(id: string, actor: Actor): Promise<WebhookSecret>;
}

// Outbound ports (persistence contracts the repositories fulfil).
export interface AutomationsRepository {
  insert(orgId: string, input: NewAutomation): Promise<Automation>;
  update(orgId: string, id: string, patch: UpdateAutomationInput): Promise<Automation | null>;
  /** Returns the deleted row (the event snapshot), or null if it didn't exist. */
  delete(orgId: string, id: string): Promise<Automation | null>;
  findById(orgId: string, id: string): Promise<Automation | null>;
  /** All rows whose triggers include `trigger`, enabled and disabled alike — the service filters to `enabled`. */
  listByTrigger(orgId: string, trigger: string): Promise<Automation[]>;
  listSchedules(): Promise<ScheduledAutomation[]>;
  /** Keyed by (orgId, automationId, event.id); returns `null` if this event was already run for this automation (duplicate). */
  insertRun(orgId: string, run: NewAutomationRun): Promise<AutomationRun | null>;
  findRunById(orgId: string, id: string): Promise<AutomationRun | null>;
  /** Puts a finished run back to running with no results; `null` if it's missing or still running. */
  restartRun(orgId: string, id: string, startedAt: Date): Promise<AutomationRun | null>;
  recordRunOutcome(
    orgId: string,
    id: string,
    outcome: {
      status: AutomationRun['status'];
      actionResults: AutomationRun['actionResults'];
      finishedAt: Date;
    },
  ): Promise<AutomationRun | null>;
  recentRecipients(
    orgId: string,
    automationId: string,
    chatId: string,
    since: Date,
  ): Promise<string[]>;
  insertNotifications(
    orgId: string,
    rows: NewNotification[],
    deliveries: NewDelivery[],
  ): Promise<void>;
  usersNotified(orgId: string, filter: NotifiedFilter): Promise<string[]>;
  pendingDeliveriesForEvent(orgId: string, sourceEventId: string): Promise<{ id: string }[]>;
  findDelivery(
    orgId: string,
    deliveryId: string,
  ): Promise<{ delivery: Delivery; notification: StoredNotification } | null>;
  /** Pending → sending. False when another attempt already claimed the row. */
  claimDelivery(orgId: string, deliveryId: string): Promise<boolean>;
  markDeliverySent(orgId: string, deliveryId: string, at: Date): Promise<void>;
  recordDeliveryError(orgId: string, deliveryId: string, error: string): Promise<void>;
  markDeliveryFailed(orgId: string, deliveryId: string, error: string): Promise<void>;
  markRead(orgId: string, userId: string, notificationId: string, at: Date): Promise<boolean>;
  markAllRead(orgId: string, userId: string, filter: NotificationFilter, at: Date): Promise<number>;
  unreadSubjectIds(orgId: string, userId: string, about: NotificationsAbout): Promise<string[]>;
  markReadAbout(
    orgId: string,
    userId: string,
    about: NotificationsAbout,
    at: Date,
  ): Promise<number>;
}

export interface NotifiedFilter {
  userIds: string[];
  types: string[];
  subjectIds: string[];
  before?: Date;
}

export interface NotificationsAbout {
  type: string;
  subject?: SubjectRef;
  parent?: SubjectRef;
  subjectIds?: string[];
}

/** Tx-scoped port bundle for this context's mutating use cases — every member
 *  is bound to the UnitOfWork's transaction, so the write(s) and the event
 *  append commit or roll back as one. */
export interface AutomationsTxScope {
  automations: AutomationsRepository;
  credentials: CredentialStore;
  outbox: OutboxAppender;
}

export type AutomationsUnitOfWork = UnitOfWork<AutomationsTxScope>;
