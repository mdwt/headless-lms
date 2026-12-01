import type { ResolvedChannel } from '../../shared/notification-settings.js';
// reporting/member — read model. Reuses the content domain's Course/Module
// entities (identical wire shape); adds the enrollment reference the service
// resolves against the content service.
import type { DigestSchedule, JsonValue, Reason, Scope, SubjectRef } from '../../types/index.js';

export interface NotificationItemView {
  type: SubjectRef['type'];
  id: string;
  title?: string;
  excerpt?: string;
}

export interface NotificationView {
  id: string;
  type: string;
  scope: Scope;
  reasons: Reason[];
  matchedReason: Reason;
  category: string;
  display: Record<string, JsonValue>;
  community: { id: string; title: string } | null;
  space: { id: string; name: string } | null;
  actor: { orgUserId: string; name: string | null; imageUrl: string | null } | null;
  subject: NotificationItemView | null;
  parent: NotificationItemView | null;
  createdAt: Date;
  readAt: Date | null;
}

export interface NotificationUnreadCounts {
  org: number;
  communities: { communityId: string; unread: number }[];
}

export interface NotificationsView {
  rows: NotificationView[];
  total: number;
  page: number;
  pageSize: number;
  unreadCount: number;
}

export interface SettingsChannelView extends ResolvedChannel {
  default: boolean;
}

export interface NotificationSettingsCategoryView {
  key: string;
  perSpace: boolean;
  channels: SettingsChannelView[];
  spaces?: { spaceId: string; name: string; channels: SettingsChannelView[] }[];
}

export interface CommunityNotificationSettingsView {
  communityId: string;
  digest: DigestSchedule | null;
  categories: NotificationSettingsCategoryView[];
}

export interface OrgNotificationSettingsView {
  categories: NotificationSettingsCategoryView[];
}
