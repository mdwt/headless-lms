import { NotFoundError } from '../../shared/errors.js';
import { noopLogger } from '../../shared/logger.js';
import type { Logger } from '../../shared/ports.js';
import type { NotificationFilter } from '../../types/index.js';
import type { MemberActor } from '../../identity/index.js';
import { automationEvents } from '../events.js';
import type { AutomationsUnitOfWork, NotificationsService } from '../ports.js';

export type NotificationsServiceParams = {
  uow: AutomationsUnitOfWork;
  logger?: Logger;
};

export class NotificationsServiceImpl implements NotificationsService {
  private readonly uow: AutomationsUnitOfWork;
  private readonly logger: Logger;

  constructor(params: NotificationsServiceParams) {
    this.uow = params.uow;
    this.logger = params.logger ?? noopLogger;
  }

  async markRead(notificationId: string, actor: MemberActor): Promise<void> {
    await this.uow.run(async ({ automations, outbox }) => {
      if (!(await automations.markRead(actor.orgId, actor.userId, notificationId, new Date()))) {
        throw new NotFoundError('Notification', notificationId);
      }
      await outbox.append([
        automationEvents.notificationsRead.make({
          orgId: actor.orgId,
          data: { userId: actor.userId, notificationId, marked: 1 },
          metadata: { actorId: actor.id },
        }),
      ]);
    });
    this.logger.info('notification marked read', {
      orgId: actor.orgId,
      userId: actor.userId,
      notificationId,
    });
  }

  async markAllRead(filter: NotificationFilter, actor: MemberActor): Promise<{ marked: number }> {
    const marked = await this.uow.run(async ({ automations, outbox }) => {
      const count = await automations.markAllRead(actor.orgId, actor.userId, filter, new Date());
      if (count > 0) {
        await outbox.append([
          automationEvents.notificationsRead.make({
            orgId: actor.orgId,
            data: { userId: actor.userId, notificationId: null, marked: count },
            metadata: { actorId: actor.id },
          }),
        ]);
      }
      return count;
    });
    this.logger.info('notifications marked read', {
      orgId: actor.orgId,
      userId: actor.userId,
      marked,
    });
    return { marked };
  }
}
