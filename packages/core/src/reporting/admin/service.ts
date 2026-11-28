import type { Actor } from '../../shared/actor.js';
import { NotFoundError } from '../../shared/errors.js';
import {
  MEMBER_ROLE_KEY,
  type OrganizationService,
  type OrgUserPerson,
} from '../../organizations/index.js';
import type { UserSort } from '../../identity/index.js';
import type { EventsService } from '../../content/index.js';
import type { FileUrls } from '../../assets/index.js';
import type {
  CommunityAnalytics,
  CommunityMember,
  CommunityMembersQuery,
  CourseAnalytics,
  CourseEnrollmentPoint,
  CourseLearnersPage,
  CourseLearnersQuery,
  EnrollmentPoint,
  EventAnalytics,
  EventAttendee,
  OverviewStats,
  Page,
  SpaceRosterPage,
  SpaceRosterQuery,
  Student,
  StudentAnalytics,
  StudentRow,
  StudentsQuery,
} from './model.js';
import type {
  AdminReportRepository,
  AdminReportService,
  PermissionsReader,
  SpaceOpenersReader,
} from './ports.js';
import { attendeeView, peopleById } from '../events/index.js';

type People = Pick<OrganizationService, 'getOrgUserProfilesByIds' | 'listOrgUserIds'>;

export type AdminReportServiceParams = {
  repo: AdminReportRepository;
  permissions: PermissionsReader;
  people: People;
  spaces: SpaceOpenersReader;
  events: Pick<EventsService, 'findEvent'>;
  fileUrls: Pick<FileUrls, 'publicImage'>;
};

export class AdminReportServiceImpl implements AdminReportService {
  private readonly repo: AdminReportRepository;
  private readonly permissions: PermissionsReader;
  private readonly people: People;
  private readonly spaces: SpaceOpenersReader;
  private readonly events: Pick<EventsService, 'findEvent'>;
  private readonly fileUrls: Pick<FileUrls, 'publicImage'>;

  constructor(params: AdminReportServiceParams) {
    this.repo = params.repo;
    this.permissions = params.permissions;
    this.people = params.people;
    this.spaces = params.spaces;
    this.events = params.events;
    this.fileUrls = params.fileUrls;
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
  ): Promise<CourseLearnersPage> {
    actor.permissions.require('progress:read', courseId);
    const descending = query.sort?.startsWith('-') ?? false;
    const byName = (query.sort?.replace(/^-/, '') ?? 'name') === 'name';
    const people = await this.matching(
      actor.orgId,
      query.search,
      byName ? nameSort(descending) : undefined,
    );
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

  async listStudents(query: StudentsQuery, actor: Actor): Promise<Page<Student>> {
    actor.permissions.require('people:read');
    const orgId = actor.orgId;
    const [people, invitedTeam] = await Promise.all([
      this.matching(orgId, query.search, studentNameSort(query.sort)),
      this.invitedTeam(orgId),
    ]);
    const page = await this.repo.listStudents(orgId, {
      ...query,
      ...(people && { people }),
      invitedTeam,
    });
    return { ...page, rows: await this.withItemRoles(orgId, page.rows) };
  }

  async getStudent(id: string, actor: Actor): Promise<Student> {
    actor.permissions.require('people:read');
    const row = found(await this.repo.getStudent(actor.orgId, id), 'Student', id);
    const [student] = await this.withItemRoles(actor.orgId, [row]);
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

  async spaceRoster(
    communityId: string,
    spaceId: string,
    query: SpaceRosterQuery,
    actor: Actor,
  ): Promise<SpaceRosterPage> {
    actor.permissions.require('communities:moderate', communityId);
    const orgId = actor.orgId;
    const [excluding, people] = await Promise.all([
      this.spaces.everySpaceOpeners(orgId, communityId),
      this.matching(orgId, query.search, undefined),
    ]);
    const page = found(
      await this.repo.spaceRoster(orgId, communityId, spaceId, {
        ...query,
        excluding,
        ...(people && { people }),
      }),
      'Space',
      spaceId,
    );
    const persons = await peopleById(
      this.people,
      orgId,
      page.rows.map((row) => row.id),
    );
    return {
      ...page,
      rows: page.rows.map((row) => ({ ...row, ...profileOf(persons.get(row.id)) })),
    };
  }

  async communityMembers(
    communityId: string,
    query: CommunityMembersQuery,
    actor: Actor,
  ): Promise<Page<CommunityMember>> {
    actor.permissions.require('access:read');
    const orgId = actor.orgId;
    const [excluding, people] = await Promise.all([
      query.notInSpace ? this.spaces.everySpaceOpeners(orgId, communityId) : undefined,
      this.people.listOrgUserIds(orgId, { search: query.search?.trim(), sort: 'firstName' }),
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
    query: { page: number; pageSize: number },
    actor: Actor,
  ): Promise<Page<EventAttendee>> {
    actor.permissions.require('events:read', eventId);
    found(await this.events.findEvent(eventId, actor), 'Event', eventId);
    const page = await this.repo.eventAttendees(actor.orgId, eventId, query);
    const persons = await peopleById(
      this.people,
      actor.orgId,
      page.rows.map((row) => row.orgUserId),
    );
    return {
      ...page,
      rows: page.rows.map((row) =>
        attendeeView(actor.orgId, row, persons.get(row.orgUserId), this.fileUrls),
      ),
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
    const emails = new Set(
      (await this.repo.listTeamInviteEmails(orgId, MEMBER_ROLE_KEY)).map((email) =>
        email.toLowerCase(),
      ),
    );
    if (emails.size === 0) {
      return [];
    }
    const invited = await this.people.listOrgUserIds(orgId, { status: 'invited' });
    const persons =
      invited.length > 0 ? await this.people.getOrgUserProfilesByIds(orgId, invited) : [];
    return persons.flatMap((person) =>
      person.email && emails.has(person.email.toLowerCase()) ? [person.id] : [],
    );
  }

  private async withItemRoles(orgId: string, rows: StudentRow[]): Promise<Student[]> {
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
        return role ? [{ ...item, roleKey: role.key, roleName: role.name }] : [];
      }),
    }));
  }
}

function profileOf(
  person: OrgUserPerson | undefined,
): Pick<Student, 'firstName' | 'lastName' | 'email' | 'image'> {
  return {
    firstName: person?.firstName ?? null,
    lastName: person?.lastName ?? null,
    email: person?.email ?? null,
    image: person?.image ?? null,
  };
}

function nameSort(descending: boolean): UserSort {
  return descending ? '-firstName' : 'firstName';
}

function studentNameSort(sort: string | undefined): UserSort | undefined {
  const descending = sort?.startsWith('-') ?? false;
  const field = sort?.replace(/^-/, '');
  switch (field) {
    case 'entitlementCount':
    case 'avgProgress':
    case 'joinedAt':
    case 'lastActiveAt':
      return undefined;
    case 'email':
    case 'lastName':
      return sort as UserSort;
    default:
      return nameSort(descending);
  }
}

function found<T>(value: T | null | undefined, what: string, id: string): T {
  if (value === null || value === undefined) {
    throw new NotFoundError(what, id);
  }
  return value;
}
