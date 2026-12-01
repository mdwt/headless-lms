import type { ContentServicePort } from '../../content/index.js';
import { NotFoundError } from '../../shared/errors.js';
import type { EntitlementsService } from '../../entitlements/index.js';
import type { FileUrls } from '../../assets/index.js';
import type { OrganizationService } from '../../organizations/index.js';
import type { ItemTitles as DiscussionItemTitles } from '../../discussion/index.js';
import type { ItemTitles as ContentItemTitles } from '../../content/index.js';
import type { MemberActor, NotificationSettingsService } from '../../identity/index.js';
import {
  applicableCategories,
  type ListedNotification,
  type NotificationsService,
} from '../../automations/index.js';
import type { ChannelRegistry, NotificationCategoryService } from '../../shared/ports.js';
import { resolveChannels } from '../../shared/notification-settings.js';
import { channelOrder } from '../../shared/notification-categories.js';
import type {
  NotificationCategory,
  NotificationFilter,
  StoredSetting,
  SubjectRef,
} from '../../types/index.js';
import type { Actor } from '../../shared/actor.js';
import type {
  NotificationItemView,
  NotificationView,
  NotificationsView,
  NotificationUnreadCounts,
  CommunityNotificationSettingsView,
  NotificationSettingsCategoryView,
  OrgNotificationSettingsView,
  SettingsChannelView,
} from './model.js';
import type { MemberReportService } from './ports.js';
import { orgImageAssetId, peopleById, shownName } from '../events/index.js';

function refKey(ref: SubjectRef): string {
  return `${ref.type}:${ref.id}`;
}

function itemView(
  ref: SubjectRef | null,
  titles: Record<string, { title: string; excerpt?: string }>,
): NotificationItemView | null {
  const found = ref ? titles[refKey(ref)] : undefined;
  if (!ref || !found) {
    return null;
  }
  return found.excerpt !== undefined
    ? { type: ref.type, id: ref.id, excerpt: found.excerpt }
    : { type: ref.type, id: ref.id, title: found.title };
}

type MemberAccess = Pick<
  EntitlementsService,
  'isCommunityMember' | 'openSpaceIds' | 'listAccessibleContent' | 'openCommunityIds'
>;

type MemberContent = Pick<ContentServicePort, 'findDownload' | 'findCommunity' | 'listSpaces'>;

type MemberPeople = Pick<OrganizationService, 'systemActor' | 'getOrgUserProfilesByIds'>;

export type MemberReportServiceParams = {
  content: MemberContent;
  fileUrls: FileUrls;
  access: MemberAccess;
  people: MemberPeople;
  notifications: Pick<NotificationsService, 'list' | 'get' | 'unreadCounts'>;
  titles: { discussion: DiscussionItemTitles; content: ContentItemTitles };
  notificationCategories: {
    community: Pick<NotificationCategoryService, 'get'>;
    org: Pick<NotificationCategoryService, 'get'>;
  };
  notificationSettings: Pick<NotificationSettingsService, 'get'>;
  channels: Pick<ChannelRegistry, 'list'>;
};

export class MemberReportServiceImpl implements MemberReportService {
  private readonly content: MemberContent;
  private readonly fileUrls: FileUrls;
  private readonly access: MemberAccess;
  private readonly people: MemberPeople;
  private readonly notificationList: Pick<NotificationsService, 'list' | 'get' | 'unreadCounts'>;
  private readonly titles: MemberReportServiceParams['titles'];
  private readonly notificationCategories: MemberReportServiceParams['notificationCategories'];
  private readonly notificationSettings: Pick<NotificationSettingsService, 'get'>;
  private readonly channels: Pick<ChannelRegistry, 'list'>;

  constructor(params: MemberReportServiceParams) {
    this.content = params.content;
    this.fileUrls = params.fileUrls;
    this.access = params.access;
    this.people = params.people;
    this.notificationList = params.notifications;
    this.titles = params.titles;
    this.notificationCategories = params.notificationCategories;
    this.notificationSettings = params.notificationSettings;
    this.channels = params.channels;
  }

  private system(actor: Actor): Actor {
    return this.people.systemActor(actor.orgId);
  }

  async communityNotificationSettings(
    communityId: string,
    actor: MemberActor,
  ): Promise<CommunityNotificationSettingsView> {
    if (!(await this.access.isCommunityMember(communityId, actor))) {
      throw new NotFoundError('Community', communityId);
    }
    const orgId = actor.orgId;
    const system = this.system(actor);
    const [list, settings, spaceIds, spaces, community] = await Promise.all([
      this.notificationCategories.community.get(communityId, system),
      this.notificationSettings.get(orgId, actor.userId, { communityId }),
      this.access.openSpaceIds(communityId, actor),
      this.content.listSpaces(communityId, system),
      this.content.findCommunity(communityId, system),
    ]);
    const open = new Set(spaceIds);
    return {
      communityId,
      digest: community?.settings.digest ?? null,
      categories: this.settingsView(
        applicableCategories(list.categories, actor.permissions, { communityId }),
        settings,
        spaces
          .filter((space) => open.has(space.id))
          .map((space) => ({ spaceId: space.id, name: space.name })),
      ),
    };
  }

  async orgNotificationSettings(actor: MemberActor): Promise<OrgNotificationSettingsView> {
    const orgId = actor.orgId;
    const [list, settings] = await Promise.all([
      this.notificationCategories.org.get(orgId, this.system(actor)),
      this.notificationSettings.get(orgId, actor.userId, 'org'),
    ]);
    return {
      categories: this.settingsView(
        applicableCategories(list.categories, actor.permissions, 'org'),
        settings,
        [],
      ),
    };
  }

  private settingsView(
    categories: NotificationCategory[],
    settings: StoredSetting[],
    spaces: { spaceId: string; name: string }[],
  ): NotificationSettingsCategoryView[] {
    const configured = channelOrder(this.channels.list());
    const channelsAt = (
      category: NotificationCategory,
      spaceId: string | null,
    ): SettingsChannelView[] => {
      const withoutLevel = settings.filter(
        (setting) => setting.category !== category.key || setting.spaceId !== spaceId,
      );
      const fallback = new Map(
        resolveChannels(category, withoutLevel, spaceId, configured).map((resolved) => [
          resolved.channel,
          resolved.enabled,
        ]),
      );
      return resolveChannels(category, settings, spaceId, configured).map((resolved) => ({
        ...resolved,
        default: fallback.get(resolved.channel) ?? resolved.enabled,
      }));
    };
    return categories.map((category) => {
      const perSpace = category.perSpace === true;
      const view: NotificationSettingsCategoryView = {
        key: category.key,
        perSpace,
        channels: channelsAt(category, null),
      };
      if (perSpace) {
        view.spaces = spaces.map(({ spaceId, name }) => ({
          spaceId,
          name,
          channels: channelsAt(category, spaceId),
        }));
      }
      return view;
    });
  }

  async notifications(
    filter: NotificationFilter,
    page: { page: number; pageSize: number },
    actor: MemberActor,
  ): Promise<NotificationsView> {
    const listed = await this.notificationList.list(filter, page, actor);
    return {
      rows: await this.describeNotifications(actor, listed.items),
      total: listed.total,
      page: page.page,
      pageSize: page.pageSize,
      unreadCount: listed.unreadCount,
    };
  }

  async notification(notificationId: string, actor: MemberActor): Promise<NotificationView> {
    const found = await this.notificationList.get(notificationId, actor);
    const [view] = found ? await this.describeNotifications(actor, [found]) : [];
    if (!view) {
      throw new NotFoundError('Notification', notificationId);
    }
    return view;
  }

  async notificationUnreadCounts(actor: MemberActor): Promise<NotificationUnreadCounts> {
    const communityIds = await this.access.openCommunityIds(actor);
    return this.notificationList.unreadCounts(communityIds, actor);
  }

  private async describeNotifications(
    actor: Actor,
    rows: ListedNotification[],
  ): Promise<NotificationView[]> {
    const orgId = actor.orgId;
    const refs = rows.flatMap((row) => [
      ...(row.subject ? [row.subject] : []),
      ...(row.parent ? [row.parent] : []),
      ...(row.communityId ? [{ type: 'community' as const, id: row.communityId }] : []),
      ...(row.spaceId ? [{ type: 'space' as const, id: row.spaceId }] : []),
    ]);
    const actorIds = [...new Set(rows.flatMap((row) => row.actorId ?? []))];
    const [people, discussionTitles, contentTitles] = await Promise.all([
      peopleById(this.people, orgId, actorIds),
      this.titles.discussion.titlesFor(refs, actor),
      this.titles.content.titlesFor(refs, actor),
    ]);
    const titles = { ...contentTitles, ...discussionTitles };
    return rows.map((row) => {
      const person = row.actorId ? people.get(row.actorId) : undefined;
      const imageAssetId = orgImageAssetId(orgId, person);
      const community = row.communityId ? titles[`community:${row.communityId}`] : undefined;
      const space = row.spaceId ? titles[`space:${row.spaceId}`] : undefined;
      return {
        id: row.id,
        type: row.type,
        scope: row.scope,
        reasons: row.reasons,
        matchedReason: row.matchedReason,
        category: row.category,
        display: row.display,
        community:
          row.communityId && community ? { id: row.communityId, title: community.title } : null,
        space: row.spaceId && space ? { id: row.spaceId, name: space.title } : null,
        actor: person
          ? {
              orgUserId: person.id,
              name: shownName(person),
              imageUrl: imageAssetId
                ? this.fileUrls.publicImage(orgId, person.id, imageAssetId)
                : null,
            }
          : null,
        subject: itemView(row.subject, titles),
        parent: itemView(row.parent, titles),
        createdAt: row.createdAt,
        readAt: row.readAt,
      };
    });
  }
}
