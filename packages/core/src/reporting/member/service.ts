import type { ContentServicePort } from '../../content/index.js';
import { NotFoundError } from '../../shared/errors.js';
import type { EntitlementsService } from '../../entitlements/index.js';
import type { ProgressService } from '../../progress/index.js';
import type { FileUrls } from '../../assets/index.js';
import type { OrganizationService } from '../../organizations/index.js';
import { PERMISSION_KEYS } from '../../types/schemas/organizations.js';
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
} from './model.js';
import type { MemberReportRepository, MemberReportService } from './ports.js';
import { orgImageAssetId, peopleById, shownName } from '../events/index.js';

function isActivityPublished(settings: unknown): boolean {
  return (settings as { published?: boolean } | null)?.published !== false;
}

type MemberAccess = Pick<
  EntitlementsService,
  'isCommunityMember' | 'hasAccess' | 'listAccessibleContent'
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
};

export class MemberReportServiceImpl implements MemberReportService {
  private readonly repo: MemberReportRepository;
  private readonly content: MemberContent;
  private readonly progress: Pick<ProgressService, 'get' | 'listByTargets'>;
  private readonly fileUrls: FileUrls;
  private readonly access: MemberAccess;
  private readonly people: MemberPeople;

  constructor(params: MemberReportServiceParams) {
    this.repo = params.repo;
    this.content = params.content;
    this.progress = params.progress;
    this.fileUrls = params.fileUrls;
    this.access = params.access;
    this.people = params.people;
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
