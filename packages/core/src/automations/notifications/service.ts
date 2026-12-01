import { NotFoundError } from '../../shared/errors.js';
import { noopLogger } from '../../shared/logger.js';
import type { Logger } from '../../shared/ports.js';
import type { NotificationFilter } from '../../types/index.js';
import type { MemberActor } from '../../identity/index.js';
import type { AutomationsRepository, NotificationsService } from '../ports.js';

export type NotificationsServiceParams = {
  repo: Pick<AutomationsRepository, 'markRead' | 'markAllRead'>;
  logger?: Logger;
};

export class NotificationsServiceImpl implements NotificationsService {
  private readonly repo: NotificationsServiceParams['repo'];
  private readonly logger: Logger;

  constructor(params: NotificationsServiceParams) {
    this.repo = params.repo;
    this.logger = params.logger ?? noopLogger;
  }

  async markRead(notificationId: string, actor: MemberActor): Promise<void> {
    if (!(await this.repo.markRead(actor.orgId, actor.userId, notificationId, new Date()))) {
      throw new NotFoundError('Notification', notificationId);
    }
  }

  async markAllRead(filter: NotificationFilter, actor: MemberActor): Promise<{ marked: number }> {
    const marked = await this.repo.markAllRead(actor.orgId, actor.userId, filter, new Date());
    this.logger.debug('notifications marked read', {
      orgId: actor.orgId,
      userId: actor.userId,
      marked,
    });
    return { marked };
  }
}
