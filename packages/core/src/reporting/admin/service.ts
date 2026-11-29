import type { Actor } from '../../shared/actor.js';
import { ForbiddenError, NotFoundError } from '../../shared/errors.js';
import type { EventsService } from '../../content/index.js';
import { personOf, readScopeOf, readsContent } from '../../organizations/index.js';
import type { AssetFiles } from '../../assets/index.js';
import type { DownloadFile, EventFile, LinkedFilesQuery } from '../../types/index.js';
import { withFileLinks } from '../files.js';
import type {
  CommunityAnalytics,
  CommunitySummary,
  CourseAnalytics,
  CourseEnrollmentPoint,
  CourseLearner,
  CourseLearnersQuery,
  CourseSummary,
  DownloadSummary,
  EnrollmentPoint,
  EntitlementOverviewQuery,
  EntitlementOverviewRow,
  EventAnalytics,
  OverviewStats,
  Page,
  StudentAnalytics,
} from './model.js';
import type {
  AdminReportRepository,
  AdminReportService,
  CommentCountsReader,
  ModerationCountsReader,
} from './ports.js';

export type AdminReportServiceParams = {
  repo: AdminReportRepository;
  comments: CommentCountsReader;
  moderation: ModerationCountsReader;
  events: Pick<EventsService, 'findEvent'>;
  files: Pick<AssetFiles, 'fileLinks'>;
};

export class AdminReportServiceImpl implements AdminReportService {
  private readonly repo: AdminReportRepository;
  private readonly comments: CommentCountsReader;
  private readonly moderation: ModerationCountsReader;
  private readonly events: Pick<EventsService, 'findEvent'>;
  private readonly files: Pick<AssetFiles, 'fileLinks'>;

  constructor(params: AdminReportServiceParams) {
    this.repo = params.repo;
    this.comments = params.comments;
    this.moderation = params.moderation;
    this.events = params.events;
    this.files = params.files;
  }

  async overview(actor: Actor): Promise<OverviewStats> {
    actor.permissions.require('analytics:read');
    return this.repo.overview(actor.orgId);
  }

  async enrollments(days: number, actor: Actor): Promise<EnrollmentPoint[]> {
    actor.permissions.require('analytics:read');
    return this.repo.enrollments(actor.orgId, days);
  }

  async courseAnalytics(courseId: string, actor: Actor): Promise<CourseAnalytics> {
    actor.permissions.require('progress:read', courseId);
    return found(await this.repo.courseAnalytics(actor.orgId, courseId), 'Course', courseId);
  }

  async courseEnrollments(
    courseId: string,
    days: number,
    actor: Actor,
  ): Promise<CourseEnrollmentPoint[]> {
    actor.permissions.require('progress:read', courseId);
    return found(
      await this.repo.courseEnrollments(actor.orgId, courseId, days),
      'Course',
      courseId,
    );
  }

  async courseSummary(courseId: string, actor: Actor): Promise<CourseSummary> {
    const learners = actor.permissions.has('progress:read', courseId);
    const moderates = actor.permissions.has('courses:moderate', courseId);
    if (!learners && !moderates) {
      throw new ForbiddenError('You need progress:read or courses:moderate on this course');
    }
    const [counts, comments] = await Promise.all([
      this.repo.courseLearnerCounts(actor.orgId, courseId),
      moderates ? this.comments.commentCounts(courseId, actor) : null,
    ]);
    const held = found(counts, 'Course', courseId);
    return { learners: learners ? held : null, comments };
  }

  /** Each learner's name and email (people), grant (access), the course and their progress in it:
   *  the read needs the permission for each. */
  async courseLearners(
    courseId: string,
    query: CourseLearnersQuery,
    actor: Actor,
  ): Promise<Page<CourseLearner>> {
    actor.permissions.require('people:read');
    actor.permissions.require('access:read');
    actor.permissions.require('courses:read', courseId);
    actor.permissions.require('progress:read', courseId);
    return found(await this.repo.courseLearners(actor.orgId, courseId, query), 'Course', courseId);
  }

  /** The org's grants, each with its holder and what it opens. Grants need
   *  `access:read` and holders `people:read`; a title shows only when the
   *  caller can read that product or bundle. */
  async entitlements(
    query: EntitlementOverviewQuery,
    actor: Actor,
  ): Promise<Page<EntitlementOverviewRow>> {
    actor.permissions.require('access:read');
    actor.permissions.require('people:read');
    const page = await this.repo.entitlements(actor.orgId, {
      ...query,
      readable: readScopeOf(actor.permissions),
    });
    return {
      ...page,
      rows: page.rows.map(({ target, profile, ...grant }) => ({
        ...grant,
        person: personOf(grant.orgUserId, profile),
        target: {
          type: target.type,
          id: target.id,
          title: readsContent(actor.permissions, target.type, target.id) ? target.title : null,
        },
      })),
    };
  }

  async downloadSummary(downloadId: string, actor: Actor): Promise<DownloadSummary> {
    const access = actor.permissions.has('access:read');
    const files = actor.permissions.has('downloads:read', downloadId);
    if (!access && !files) {
      throw new ForbiddenError('You need access:read, or downloads:read on this download');
    }
    const [people, totals] = await Promise.all([
      access ? this.repo.downloadAccessCount(actor.orgId, downloadId) : undefined,
      files ? this.repo.downloadFileTotals(actor.orgId, downloadId) : undefined,
    ]);
    if (people === null || totals === null) {
      throw new NotFoundError('Download', downloadId);
    }
    return {
      people: people ?? null,
      files: totals?.files ?? null,
      size: totals?.size ?? null,
    };
  }

  async downloadFiles(
    downloadId: string,
    query: LinkedFilesQuery,
    actor: Actor,
  ): Promise<Page<DownloadFile>> {
    actor.permissions.require('downloads:read', downloadId);
    const page = found(
      await this.repo.downloadFiles(actor.orgId, downloadId, query),
      'Download',
      downloadId,
    );
    return withFileLinks(this.files, actor.orgId, page);
  }

  async eventFiles(
    eventId: string,
    query: LinkedFilesQuery,
    actor: Actor,
  ): Promise<Page<EventFile>> {
    actor.permissions.require('events:read', eventId);
    found(await this.events.findEvent(eventId, actor), 'Event', eventId);
    return withFileLinks(
      this.files,
      actor.orgId,
      await this.repo.eventFiles(actor.orgId, eventId, query),
    );
  }

  async communitySummary(communityId: string, actor: Actor): Promise<CommunitySummary> {
    const reads =
      actor.permissions.has('communities:read', communityId) ||
      actor.permissions.has('communities:moderate', communityId);
    const access = actor.permissions.has('access:read');
    if (!reads && !access) {
      throw new ForbiddenError(
        'You need access:read, or communities:read or communities:moderate on this community',
      );
    }
    const [spaces, members, moderation] = await Promise.all([
      reads ? this.repo.communitySpaceCount(actor.orgId, communityId) : undefined,
      access ? this.repo.communityAccessCount(actor.orgId, communityId) : undefined,
      this.moderation.moderationCounts(communityId, actor),
    ]);
    if (spaces === null || members === null) {
      throw new NotFoundError('Community', communityId);
    }
    return { spaces: spaces ?? null, members: members ?? null, moderation };
  }

  async studentAnalytics(id: string, actor: Actor): Promise<StudentAnalytics> {
    actor.permissions.require('people:read');
    return found(await this.repo.studentAnalytics(actor.orgId, id), 'Student', id);
  }

  async communityAnalytics(communityId: string, actor: Actor): Promise<CommunityAnalytics> {
    actor.permissions.require('communities:read', communityId);
    return found(
      await this.repo.communityAnalytics(actor.orgId, communityId),
      'Community',
      communityId,
    );
  }

  async eventAnalytics(eventId: string, actor: Actor): Promise<EventAnalytics> {
    actor.permissions.require('events:read', eventId);
    const event = found(await this.events.findEvent(eventId, actor), 'Event', eventId);
    const figures = await this.repo.eventAnalytics(actor.orgId, eventId, event.startsAt);
    return { ...figures, capacity: event.settings.capacity };
  }
}

function found<T>(value: T | null | undefined, what: string, id: string): T {
  if (value === null || value === undefined) {
    throw new NotFoundError(what, id);
  }
  return value;
}
