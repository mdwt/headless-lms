import type { ContentServicePort } from '../../content/index.js';
import { NotFoundError } from '../../shared/errors.js';
import type { EntitlementsService } from '../../entitlements/index.js';
import type { ProgressService } from '../../progress/index.js';
import type { FileUrls } from '../../assets/index.js';
import type { OrganizationService } from '../../organizations/index.js';
import { PERMISSION_KEYS } from '../../types/schemas/organizations.js';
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
import type { Page } from '../../types/index.js';
import type {
  ActivityView,
  CourseProgressView,
  CourseView,
  DirectoryEntry,
  DirectoryQuery,
  DownloadFile,
  DownloadView,
  MemberViewer,
  Module,
  NotificationItemView,
  NotificationView,
  NotificationsView,
  NotificationUnreadCounts,
  CommunityNotificationSettingsView,
  NotificationSettingsCategoryView,
  OrgNotificationSettingsView,
  SettingsChannelView,
} from './model.js';
import type { MemberReportRepository, MemberReportService } from './ports.js';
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

function isActivityPublished(settings: unknown): boolean {
  return (settings as { published?: boolean } | null)?.published !== false;
}

type MemberAccess = Pick<
  EntitlementsService,
  'isCommunityMember' | 'openSpaceIds' | 'hasAccess' | 'listAccessibleContent' | 'openCommunityIds'
>;

type MemberContent = Pick<
  ContentServicePort,
  | 'findCourse'
  | 'listCourseModules'
  | 'listCourseActivityViews'
  | 'listCourseActivities'
  | 'findDownload'
  | 'listDownloadAssets'
  | 'findCommunity'
  | 'listSpaces'
>;

type MemberPeople = Pick<
  OrganizationService,
  'systemActor' | 'permissionsOfMany' | 'holders' | 'getOrgUserProfilesByIds' | 'listOrgUserIds'
>;

export type MemberReportServiceParams = {
  repo: MemberReportRepository;
  content: MemberContent;
  progress: Pick<ProgressService, 'get' | 'listByTargets'>;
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
  private readonly repo: MemberReportRepository;
  private readonly content: MemberContent;
  private readonly progress: Pick<ProgressService, 'get' | 'listByTargets'>;
  private readonly fileUrls: FileUrls;
  private readonly access: MemberAccess;
  private readonly people: MemberPeople;
  private readonly notificationList: Pick<NotificationsService, 'list' | 'get' | 'unreadCounts'>;
  private readonly titles: MemberReportServiceParams['titles'];
  private readonly notificationCategories: MemberReportServiceParams['notificationCategories'];
  private readonly notificationSettings: Pick<NotificationSettingsService, 'get'>;
  private readonly channels: Pick<ChannelRegistry, 'list'>;

  constructor(params: MemberReportServiceParams) {
    this.repo = params.repo;
    this.content = params.content;
    this.progress = params.progress;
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

  viewer(actor: Actor): MemberViewer {
    const role = actor.permissions.roleOn();
    return {
      orgUserId: actor.id,
      orgRole: { key: role.key, name: role.name },
      permissions: PERMISSION_KEYS.filter((p) => actor.permissions.anywhere(p)),
      orgPermissions: PERMISSION_KEYS.filter((p) => actor.permissions.has(p)),
    };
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

  private async opensCourse(courseId: string, actor: Actor): Promise<CourseView | null> {
    const reads = actor.permissions.has('courses:read', courseId);
    if (!reads && !(await this.access.hasAccess(actor.orgId, actor.id, courseId))) {
      return null;
    }
    const course = await this.content.findCourse(courseId, this.system(actor));
    return course && (reads || course.status === 'published') ? course : null;
  }

  private async opensDownload(downloadId: string, actor: Actor): Promise<DownloadView | null> {
    const reads = actor.permissions.has('downloads:read', downloadId);
    if (!reads && !(await this.access.hasAccess(actor.orgId, actor.id, downloadId))) {
      return null;
    }
    const download = await this.content.findDownload(downloadId, this.system(actor));
    return download && (reads || download.status === 'published') ? download : null;
  }

  async listCourses(actor: Actor): Promise<CourseView[]> {
    const ids = await this.access.listAccessibleContent(actor.orgId, actor.id, 'course');
    const system = this.system(actor);
    const courses = await Promise.all(ids.map((id) => this.content.findCourse(id, system)));
    return courses.filter((c): c is CourseView => c !== null && c.status === 'published');
  }

  private async requireCourse(courseId: string, actor: Actor): Promise<CourseView> {
    const course = await this.opensCourse(courseId, actor);
    if (!course) {
      throw new NotFoundError('Course', courseId);
    }
    return course;
  }

  getCourse(courseId: string, actor: Actor): Promise<CourseView> {
    return this.requireCourse(courseId, actor);
  }

  async listModules(courseId: string, actor: Actor): Promise<Module[]> {
    await this.requireCourse(courseId, actor);
    return this.content.listCourseModules(courseId, this.system(actor));
  }

  async listActivities(courseId: string, actor: Actor): Promise<ActivityView[]> {
    await this.requireCourse(courseId, actor);
    const activities = await this.content.listCourseActivityViews(courseId, this.system(actor));
    return activities.filter((a) => isActivityPublished(a.settings));
  }

  async courseProgress(courseId: string, actor: Actor): Promise<CourseProgressView> {
    await this.requireCourse(courseId, actor);
    const orgId = actor.orgId;
    const courseActivities = await this.content.listCourseActivities(courseId, this.system(actor));
    const ids = courseActivities.filter((a) => isActivityPublished(a.settings)).map((a) => a.id);
    const records = await this.progress.listByTargets(orgId, actor.id, ids);
    const activities: CourseProgressView['activities'] = {};
    const positions: CourseProgressView['positions'] = {};
    let done = 0;
    for (const r of records) {
      if (r.targetType !== 'activity') {
        continue;
      }
      activities[r.targetId] = r.completedAt ? 'completed' : 'in-progress';
      if (r.completedAt) {
        done += 1;
      }
      if (r.position != null) {
        positions[r.targetId] = r.position;
      }
    }
    const courseRecord = await this.progress.get(orgId, {
      orgUserId: actor.id,
      targetType: 'course',
      targetId: courseId,
    });
    return {
      activities,
      percent: ids.length > 0 ? Math.round((done / ids.length) * 100) : 0,
      completed: courseRecord?.completedAt != null,
      positions,
    };
  }

  async listDownloads(actor: Actor): Promise<DownloadView[]> {
    const ids = await this.access.listAccessibleContent(actor.orgId, actor.id, 'download');
    const system = this.system(actor);
    const rows = await Promise.all(ids.map((id) => this.content.findDownload(id, system)));
    return rows.filter((d): d is DownloadView => d !== null && d.status === 'published');
  }

  async getDownload(
    downloadId: string,
    actor: Actor,
  ): Promise<{ download: DownloadView; assets: DownloadFile[] }> {
    const download = await this.opensDownload(downloadId, actor);
    if (!download) {
      throw new NotFoundError('Download', downloadId);
    }
    const assets = await this.content.listDownloadAssets(downloadId, this.system(actor));
    return { download, assets };
  }

  async directory(
    communityId: string,
    query: DirectoryQuery,
    actor: Actor,
  ): Promise<Page<DirectoryEntry>> {
    if (!(await this.access.isCommunityMember(communityId, actor))) {
      throw new NotFoundError('Community', communityId);
    }
    const orgId = actor.orgId;
    const community = await this.content.findCommunity(communityId, this.system(actor));
    if (!community) {
      throw new NotFoundError('Community', communityId);
    }
    const search = query.search?.trim().toLowerCase();
    const [readers, ordered] = await Promise.all([
      this.people.holders(orgId, 'communities:read', communityId),
      this.people.listOrgUserIds(orgId, { search, sort: 'displayName' }),
    ]);
    const searched = search ? await peopleById(this.people, orgId, ordered) : undefined;
    const people = searched
      ? ordered.filter((id) => shownName(searched.get(id))?.toLowerCase().includes(search!))
      : ordered;
    const page = await this.repo.directory(
      orgId,
      communityId,
      { page: query.page, pageSize: query.pageSize, people },
      readers,
    );
    const [permissions, persons] = await Promise.all([
      this.people.permissionsOfMany(orgId, page.rows),
      searched ?? peopleById(this.people, orgId, page.rows),
    ]);
    return {
      ...page,
      rows: page.rows.map((orgUserId) => {
        const person = persons.get(orgUserId);
        const imageAssetId = orgImageAssetId(orgId, person);
        const held = permissions.get(orgUserId);
        const item = held?.roleOn(communityId);
        const org = held?.roleOn();
        return {
          orgUserId,
          displayName: shownName(person),
          headline: person?.headline ?? null,
          bio: person?.bio ?? null,
          imageAssetId,
          imageUrl: imageAssetId ? this.fileUrls.publicImage(orgId, orgUserId, imageAssetId) : null,
          team: (item?.team ?? false) || (org?.team ?? false),
          roleName: item?.team ? item.name : org?.team ? org.name : null,
          opensEverySpace:
            (held?.has('communities:read', communityId) ||
              held?.has('communities:moderate', communityId)) ??
            false,
        };
      }),
    };
  }
}
