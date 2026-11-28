import { NotFoundError } from '../../shared/errors.js';
import { noopLogger } from '../../shared/logger.js';
import type { Logger } from '../../shared/ports.js';
import type { NotificationFilter, NotificationListPage } from '../../types/index.js';
import type { MemberActor } from '../../identity/index.js';
import type {
  AutomationsRepository,
  ListedNotification,
  NotificationPage,
  NotificationsService,
  UnreadCounts,
  UnreadFilter,
} from '../ports.js';

export type NotificationsServiceParams = {
  repo: Pick<
    AutomationsRepository,
    'listNotifications' | 'findNotification' | 'unreadCounts' | 'markRead' | 'markAllRead'
  >;
  logger?: Logger;
};

export class NotificationsServiceImpl implements NotificationsService {
  private readonly repo: NotificationsServiceParams['repo'];
  private readonly logger: Logger;

  constructor(params: NotificationsServiceParams) {
    this.repo = params.repo;
    this.logger = params.logger ?? noopLogger;
  }

  list(
    filter: NotificationFilter,
    page: NotificationListPage,
    actor: MemberActor,
  ): Promise<NotificationPage> {
    return this.repo.listNotifications(actor.orgId, actor.userId, filter, page);
  }

  get(notificationId: string, actor: MemberActor): Promise<ListedNotification | null> {
    return this.repo.findNotification(actor.orgId, actor.userId, notificationId);
  }

  async unreadCounts(
    filter: UnreadFilter,
    communityIds: string[],
    actor: MemberActor,
  ): Promise<UnreadCounts> {
    const ids = [...new Set(communityIds)];
    const counts = await this.repo.unreadCounts(actor.orgId, actor.userId, filter, ids);
    const byCommunity = new Map(counts.communities.map((row) => [row.communityId, row.unread]));
    return {
      unread: counts.unread,
      org: counts.org,
      communities: ids.map((communityId) => ({
        communityId,
        unread: byCommunity.get(communityId) ?? 0,
      })),
    };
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
