// automations context — ports. AutomationDispatch/Executor/Engine and the
// WebhookSender contract are owned by @headless-lms/core/types and re-exported
// here so every adapter implementation shares one definition.
import type {
  Automation,
  AutomationKind,
  AutomationRun,
  CreatedWebhook,
  Page,
  Webhook,
  WebhookSecret,
} from './model.js';
import type {
  AutomationRunsQuery,
  AutomationsQuery,
  AutomationListQuery,
  WebhooksQuery,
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
  NotificationListPage,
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
  ): Promise<{ orgUserId: string; chatId: string; body: string } | null>;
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
    latest: { messageId: string; senderOrgUserId: string; body: string } | null;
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

export type ListedNotification = StoredNotification & { readAt: Date | null };

export interface NotificationPage {
  items: ListedNotification[];
  total: number;
}

export type UnreadFilter = Omit<NotificationFilter, 'unread'>;

export interface UnreadCounts {
  unread: number;
  org: number;
  communities: { communityId: string; unread: number }[];
}

export interface NotificationsService {
  list(
    filter: NotificationFilter,
    page: NotificationListPage,
    actor: MemberActor,
  ): Promise<NotificationPage>;
  get(notificationId: string, actor: MemberActor): Promise<ListedNotification | null>;
  unreadCounts(
    filter: UnreadFilter,
    communityIds: string[],
    actor: MemberActor,
  ): Promise<UnreadCounts>;
  markRead(notificationId: string, actor: MemberActor): Promise<void>;
  markAllRead(filter: NotificationFilter, actor: MemberActor): Promise<{ marked: number }>;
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
  list(query: AutomationsQuery, actor: Actor): Promise<Page<Automation>>;
  get(id: string, actor: Actor): Promise<Automation>;
  create(input: CreateAutomationInput, actor: Actor): Promise<Automation>;
  update(id: string, input: UpdateAutomationInput, actor: Actor): Promise<Automation>;
  delete(id: string, actor: Actor): Promise<void>;
  listRuns(
    automationId: string,
    query: AutomationRunsQuery,
    actor: Actor,
  ): Promise<Page<AutomationRun>>;
  rerun(automationId: string, runId: string, actor: Actor): Promise<AutomationRun>;
  listWebhooks(query: WebhooksQuery, actor: Actor): Promise<Page<Webhook>>;
  getWebhook(id: string, actor: Actor): Promise<Webhook>;
  createWebhook(input: CreateWebhookInput, actor: Actor): Promise<CreatedWebhook>;
  updateWebhook(id: string, input: UpdateWebhookInput, actor: Actor): Promise<Webhook>;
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
  listByOrg(orgId: string, query: AutomationListQuery): Promise<Page<Automation>>;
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
  listRuns(
    orgId: string,
    automationId: string,
    query: AutomationRunsQuery,
  ): Promise<Page<AutomationRun>>;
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
  pendingDeliveriesForEvent(orgId: string, sourceEventId: string): Promise<{ id: string }[]>;
  findDelivery(
    orgId: string,
    deliveryId: string,
  ): Promise<{ delivery: Delivery; notification: StoredNotification } | null>;
  markDeliverySent(orgId: string, deliveryId: string, at: Date): Promise<void>;
  recordDeliveryError(orgId: string, deliveryId: string, error: string): Promise<void>;
  markDeliveryFailed(orgId: string, deliveryId: string, error: string): Promise<void>;
  listNotifications(
    orgId: string,
    userId: string,
    filter: NotificationFilter,
    page: NotificationListPage,
  ): Promise<NotificationPage>;
  findNotification(
    orgId: string,
    userId: string,
    notificationId: string,
  ): Promise<ListedNotification | null>;
  unreadCounts(
    orgId: string,
    userId: string,
    filter: UnreadFilter,
    communityIds: string[],
  ): Promise<UnreadCounts>;
  markRead(orgId: string, userId: string, notificationId: string, at: Date): Promise<boolean>;
  markAllRead(orgId: string, userId: string, filter: NotificationFilter, at: Date): Promise<number>;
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
