import type { Actor } from '../../shared/actor.js';
import { ForbiddenError, NotFoundError } from '../../shared/errors.js';
import {
  MEMBER_ROLE_KEY,
  personOf,
  readsContent,
  type OrgUserProfile,
} from '../../organizations/index.js';
import type { UserSort } from '../../identity/index.js';
import { parseSort } from '../../types/schemas/shared.js';
import type { EventsService } from '../../content/index.js';
import type { AssetFiles, FileUrls } from '../../assets/index.js';
import type { DownloadFile, EventFile, LinkedFilesQuery } from '../../types/index.js';
import { withFileLinks } from '../files.js';
import type {
  CommunityAnalytics,
  CommunityMember,
  CommunityMembersQuery,
  CommunitySummary,
  CourseAnalytics,
  CourseEnrollmentPoint,
  CourseLearner,
  CourseLearnersQuery,
  CourseSummary,
  DownloadSummary,
  EnrollmentPoint,
  AdminEventAttendee,
  EventAnalytics,
  EventAttendeesQuery,
  OverviewStats,
  Page,
  Student,
  StudentAnalytics,
  StudentRow,
  StudentsQuery,
} from './model.js';
import type {
  AdminReportRepository,
  AdminReportService,
  CommentCountsReader,
  ModerationCountsReader,
  PeopleReader,
  PermissionsReader,
  SpaceOpenersReader,
} from './ports.js';
import { peopleById } from '../events/index.js';

export type AdminReportServiceParams = {
  repo: AdminReportRepository;
  permissions: PermissionsReader;
  people: PeopleReader;
  spaces: SpaceOpenersReader;
  comments: CommentCountsReader;
  moderation: ModerationCountsReader;
  events: Pick<EventsService, 'findEvent'>;
  fileUrls: Pick<FileUrls, 'publicImage'>;
  files: Pick<AssetFiles, 'fileLinks'>;
};

export class AdminReportServiceImpl implements AdminReportService {
  private readonly repo: AdminReportRepository;
  private readonly permissions: PermissionsReader;
  private readonly people: PeopleReader;
  private readonly spaces: SpaceOpenersReader;
  private readonly comments: CommentCountsReader;
  private readonly moderation: ModerationCountsReader;
  private readonly events: Pick<EventsService, 'findEvent'>;
  private readonly fileUrls: Pick<FileUrls, 'publicImage'>;
  private readonly files: Pick<AssetFiles, 'fileLinks'>;

  constructor(params: AdminReportServiceParams) {
    this.repo = params.repo;
    this.permissions = params.permissions;
    this.people = params.people;
    this.spaces = params.spaces;
    this.comments = params.comments;
    this.moderation = params.moderation;
    this.events = params.events;
    this.fileUrls = params.fileUrls;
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

  async courseLearners(
    courseId: string,
    query: CourseLearnersQuery,
    actor: Actor,
  ): Promise<Page<CourseLearner>> {
    actor.permissions.require('progress:read', courseId);
    const sort = parseSort(query.sort ?? 'name');
    const people = await this.matching(actor.orgId, query.search, personSort(sort));
    const page = found(
      await this.repo.courseLearners(actor.orgId, courseId, people ? { ...query, people } : query),
      'Course',
      courseId,
    );
    const persons = await peopleById(
      this.people,
      actor.orgId,
      page.rows.map((row) => row.id),
    );
    return {
      ...page,
      rows: page.rows.map((row) => ({ ...row, ...profileOf(persons.get(row.id)) })),
    };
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

  async listStudents(query: StudentsQuery, actor: Actor): Promise<Page<Student>> {
    actor.permissions.require('people:read');
    if (query.withoutAccessTo) {
      actor.permissions.require('access:read');
    }
    const orgId = actor.orgId;
    const [people, invitedTeam] = await Promise.all([
      this.matching(orgId, query.search, personSort(parseSort(query.sort ?? 'name'))),
      this.invitedTeam(orgId),
    ]);
    const page = found(
      await this.repo.listStudents(orgId, {
        ...query,
        ...(people && { people }),
        invitedTeam,
      }),
      'Content',
      query.withoutAccessTo ?? '',
    );
    return { ...page, rows: await this.withItemRoles(actor, page.rows) };
  }

  async getStudent(id: string, actor: Actor): Promise<Student> {
    actor.permissions.require('people:read');
    const row = found(await this.repo.getStudent(actor.orgId, id), 'Student', id);
    const [student] = await this.withItemRoles(actor, [row]);
    return found(student, 'Student', id);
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

  async communityMembers(
    communityId: string,
    query: CommunityMembersQuery,
    actor: Actor,
  ): Promise<Page<CommunityMember>> {
    actor.permissions.require('access:read');
    const orgId = actor.orgId;
    if (
      query.notInSpace &&
      !(await this.repo.spaceInCommunity(orgId, communityId, query.notInSpace))
    ) {
      throw new NotFoundError('Space', query.notInSpace);
    }
    const [excluding, people] = await Promise.all([
      query.notInSpace ? this.spaces.everySpaceOpeners(orgId, communityId) : undefined,
      this.people.listOrgUserIds(orgId, {
        search: query.search?.trim(),
        sort: personSort(parseSort(query.sort ?? 'name')),
      }),
    ]);
    const page = found(
      await this.repo.communityMembers(
        orgId,
        communityId,
        excluding ? { ...query, excluding, people } : { ...query, people },
      ),
      'Community',
      communityId,
    );
    const [held, openers, persons] = await Promise.all([
      this.permissions.permissionsOfMany(orgId, page.rows),
      excluding ?? this.spaces.everySpaceOpeners(orgId, communityId),
      peopleById(this.people, orgId, page.rows),
    ]);
    const opensEverySpace = new Set(openers);
    return {
      ...page,
      rows: page.rows.map((id) => {
        const permissions = held.get(id);
        const item = permissions?.roleOn(communityId);
        const org = permissions?.roleOn();
        const team = (item?.team ?? false) || (org?.team ?? false);
        const roleName = item?.team ? item.name : org?.team ? org.name : null;
        return {
          id,
          ...profileOf(persons.get(id)),
          team,
          roleName,
          opensEverySpace: opensEverySpace.has(id),
        };
      }),
    };
  }

  async eventAttendees(
    eventId: string,
    query: EventAttendeesQuery,
    actor: Actor,
  ): Promise<Page<AdminEventAttendee>> {
    actor.permissions.require('events:read', eventId);
    found(await this.events.findEvent(eventId, actor), 'Event', eventId);
    const people = await this.matching(
      actor.orgId,
      query.search,
      personSort(parseSort(query.sort ?? 'grantedAt')),
    );
    const page = await this.repo.eventAttendees(
      actor.orgId,
      eventId,
      people ? { ...query, people } : query,
    );
    const persons = await peopleById(
      this.people,
      actor.orgId,
      page.rows.map((row) => row.orgUserId),
    );
    return {
      ...page,
      rows: page.rows.map((row) => ({
        person: personOf(row.orgUserId, persons.get(row.orgUserId)),
        source: row.source,
        grantedAt: row.grantedAt,
      })),
    };
  }

  async eventAnalytics(eventId: string, actor: Actor): Promise<EventAnalytics> {
    actor.permissions.require('events:read', eventId);
    const event = found(await this.events.findEvent(eventId, actor), 'Event', eventId);
    const figures = await this.repo.eventAnalytics(actor.orgId, eventId, event.startsAt);
    return { ...figures, capacity: event.settings.capacity };
  }

  private async matching(
    orgId: string,
    search: string | undefined,
    sort: UserSort | undefined,
  ): Promise<string[] | undefined> {
    const needle = search?.trim();
    return needle || sort ? this.people.listOrgUserIds(orgId, { search: needle, sort }) : undefined;
  }

  private async invitedTeam(orgId: string): Promise<string[]> {
    const emails = await this.repo.listTeamInviteEmails(orgId, MEMBER_ROLE_KEY);
    if (emails.length === 0) {
      return [];
    }
    const orgUsers = await this.people.getOrgUsersByEmails(orgId, emails);
    return orgUsers.flatMap((orgUser) => (orgUser.status === 'invited' ? [orgUser.id] : []));
  }

  private async withItemRoles(actor: Actor, rows: StudentRow[]): Promise<Student[]> {
    const orgId = actor.orgId;
    const ids = rows.filter((row) => row.items.length > 0).map((row) => row.id);
    const [held, persons] = await Promise.all([
      ids.length > 0 ? this.permissions.permissionsOfMany(orgId, ids) : new Map(),
      peopleById(
        this.people,
        orgId,
        rows.map((row) => row.id),
      ),
    ]);
    return rows.map((row) => ({
      ...row,
      ...profileOf(persons.get(row.id)),
      items: row.items.flatMap((item) => {
        const role = held.get(row.id)?.roleOn(item.contentId);
        const title = readsContent(actor.permissions, item.contentType, item.contentId)
          ? item.title
          : null;
        return role ? [{ ...item, title, roleKey: role.key, roleName: role.name }] : [];
      }),
    }));
  }
}

function profileOf(
  person: OrgUserProfile | undefined,
): Pick<Student, 'firstName' | 'lastName' | 'email' | 'image'> {
  return {
    firstName: person?.firstName ?? null,
    lastName: person?.lastName ?? null,
    email: person?.email ?? null,
    image: person?.image ?? null,
  };
}

function personSort(sort: { field: string; direction: 'asc' | 'desc' }): UserSort | undefined {
  const descending = sort.direction === 'desc';
  switch (sort.field) {
    case 'name':
      return descending ? '-firstName' : 'firstName';
    case 'email':
      return descending ? '-email' : 'email';
    default:
      return undefined;
  }
}

function found<T>(value: T | null | undefined, what: string, id: string): T {
  if (value === null || value === undefined) {
    throw new NotFoundError(what, id);
  }
  return value;
}
