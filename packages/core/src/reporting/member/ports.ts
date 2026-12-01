import type {
  NotificationView,
  NotificationsView,
  NotificationUnreadCounts,
  CommunityNotificationSettingsView,
  OrgNotificationSettingsView,
} from './model.js';
import type { NotificationFilter } from '../../types/index.js';
import type { MemberActor } from '../../identity/index.js';

export interface MemberReportService {
  notifications(
    filter: NotificationFilter,
    page: { page: number; pageSize: number },
    actor: MemberActor,
  ): Promise<NotificationsView>;
  notification(notificationId: string, actor: MemberActor): Promise<NotificationView>;
  notificationUnreadCounts(actor: MemberActor): Promise<NotificationUnreadCounts>;
  /** The person's notification settings in a community they can open, resolved per channel. */
  communityNotificationSettings(
    communityId: string,
    actor: MemberActor,
  ): Promise<CommunityNotificationSettingsView>;
  /** The person's notification settings for the org's categories. */
  orgNotificationSettings(actor: MemberActor): Promise<OrgNotificationSettingsView>;
}
