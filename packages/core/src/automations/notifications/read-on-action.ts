import { discussionEvents, type ChatService } from '../../discussion/index.js';
import { entitlementEvents } from '../../entitlements/index.js';
import { noopLogger } from '../../shared/logger.js';
import type { DomainEvent, Logger } from '../../shared/ports.js';
import { previousStatusOf } from '../community-mail.js';
import { automationEvents } from '../events.js';
import type { AutomationsUnitOfWork, NotificationReads, NotificationsAbout } from '../ports.js';

export type NotificationReadOnActionParams = {
  uow: AutomationsUnitOfWork;
  reads: Pick<NotificationReads, 'userIdsOf'>;
  chats: Pick<ChatService, 'findMessage'>;
  now?: () => Date;
  logger?: Logger;
};

interface Handled {
  orgUserId: string;
  about: NotificationsAbout;
  readThrough?: string;
}

function handledBy(event: DomainEvent): Handled | null {
  if (event.type === discussionEvents.chatUpdated.type) {
    const parsed = discussionEvents.chatUpdated.safeParse(event);
    const actorId = event.metadata?.actorId;
    if (
      !parsed.success ||
      (parsed.data.data.status !== 'open' && parsed.data.data.status !== 'closed') ||
      previousStatusOf(event) !== 'pending' ||
      typeof actorId !== 'string'
    ) {
      return null;
    }
    return {
      orgUserId: actorId,
      about: { type: 'chat.request', subject: { type: 'chat', id: parsed.data.data.id } },
    };
  }
  if (event.type === entitlementEvents.spaceMemberUpdated.type) {
    const parsed = entitlementEvents.spaceMemberUpdated.safeParse(event);
    if (
      !parsed.success ||
      parsed.data.data.status !== 'active' ||
      previousStatusOf(event) !== 'invited'
    ) {
      return null;
    }
    return {
      orgUserId: parsed.data.data.orgUserId,
      about: { type: 'space.invited', subject: { type: 'space', id: parsed.data.data.spaceId } },
    };
  }
  if (event.type === discussionEvents.chatRead.type) {
    const parsed = discussionEvents.chatRead.safeParse(event);
    if (!parsed.success) {
      return null;
    }
    const read = parsed.data.data;
    return {
      orgUserId: read.orgUserId,
      about: { type: 'message.sent', parent: { type: 'chat', id: read.chatId } },
      readThrough: read.lastReadMessageId,
    };
  }
  return null;
}

export class NotificationReadOnAction {
  private readonly uow: AutomationsUnitOfWork;
  private readonly reads: Pick<NotificationReads, 'userIdsOf'>;
  private readonly chats: Pick<ChatService, 'findMessage'>;
  private readonly now: () => Date;
  private readonly logger: Logger;

  constructor(params: NotificationReadOnActionParams) {
    this.uow = params.uow;
    this.reads = params.reads;
    this.chats = params.chats;
    this.now = params.now ?? (() => new Date());
    this.logger = params.logger ?? noopLogger;
  }

  async handle(event: DomainEvent): Promise<void> {
    const handled = handledBy(event);
    if (!handled) {
      return;
    }
    const orgId = event.orgId;
    const userId = (await this.reads.userIdsOf(orgId, [handled.orgUserId]))[handled.orgUserId];
    if (!userId) {
      return;
    }
    const about = handled.readThrough
      ? await this.readThrough(orgId, userId, handled.about, handled.readThrough)
      : handled.about;
    if (about.subjectIds?.length === 0) {
      return;
    }
    const marked = await this.uow.run(async ({ automations, outbox }) => {
      const count = await automations.markReadAbout(orgId, userId, about, this.now());
      if (count > 0) {
        await outbox.append([
          automationEvents.notificationsRead.make({
            orgId,
            data: { userId, notificationId: null, marked: count },
            metadata: { actorId: handled.orgUserId },
          }),
        ]);
      }
      return count;
    });
    if (marked > 0) {
      this.logger.info('notifications marked read on action', {
        orgId,
        userId,
        type: handled.about.type,
        sourceEventId: event.id,
        marked,
      });
    }
  }

  private async readThrough(
    orgId: string,
    userId: string,
    about: NotificationsAbout,
    messageId: string,
  ): Promise<NotificationsAbout> {
    const unread = await this.uow.run(({ automations }) =>
      automations.unreadSubjectIds(orgId, userId, about),
    );
    const last = unread.length > 0 ? await this.chats.findMessage(orgId, messageId) : null;
    if (!last) {
      return { ...about, subjectIds: [] };
    }
    const subjectIds: string[] = [];
    for (const id of unread) {
      const message = await this.chats.findMessage(orgId, id);
      if (message && message.createdAt.getTime() <= last.createdAt.getTime()) {
        subjectIds.push(id);
      }
    }
    return { ...about, subjectIds };
  }
}
