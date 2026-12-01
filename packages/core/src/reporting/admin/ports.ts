// reporting/admin — ports.
import type { Actor, EffectivePermissions } from '../../shared/actor.js';
import type { OrganizationService } from '../../organizations/index.js';
import type {
  CommunityAnalytics,
  CommunityMember,
  CommunityMembersQuery,
  CourseAnalytics,
  EventAnalytics,
  OverviewStats,
  Page,
  SpaceRosterPage,
  SpaceRosterQuery,
  SpaceRosterRow,
  StudentAnalytics,
} from './model.js';

export interface AdminReportService {
  overview(actor: Actor): Promise<OverviewStats>;
  courseAnalytics(courseId: string, actor: Actor): Promise<CourseAnalytics>;
  studentAnalytics(id: string, actor: Actor): Promise<StudentAnalytics>;
  communityAnalytics(communityId: string, actor: Actor): Promise<CommunityAnalytics>;
  communityMembers(
    communityId: string,
    query: CommunityMembersQuery,
    actor: Actor,
  ): Promise<Page<CommunityMember>>;
  spaceRoster(
    communityId: string,
    spaceId: string,
    query: SpaceRosterQuery,
    actor: Actor,
  ): Promise<SpaceRosterPage>;
  eventAnalytics(eventId: string, actor: Actor): Promise<EventAnalytics>;
}

export interface PermissionsReader {
  permissionsOfMany(
    orgId: string,
    orgUserIds: string[],
  ): Promise<Map<string, EffectivePermissions>>;
}

export type PeopleReader = Pick<OrganizationService, 'getOrgUserProfilesByIds' | 'listOrgUserIds'>;

export interface SpaceOpenersReader {
  everySpaceOpeners(orgId: string, communityId: string): Promise<string[]>;
}

export interface AdminReportRepository {
  overview(orgId: string): Promise<OverviewStats>;
  courseAnalytics(orgId: string, courseId: string): Promise<CourseAnalytics | null>;
  studentAnalytics(orgId: string, id: string): Promise<StudentAnalytics | null>;
  communityAnalytics(orgId: string, communityId: string): Promise<CommunityAnalytics | null>;
  communityMembers(
    orgId: string,
    communityId: string,
    query: CommunityMembersQuery & { excluding?: string[]; people: string[] },
  ): Promise<Page<string> | null>;
  spaceRoster(
    orgId: string,
    communityId: string,
    spaceId: string,
    query: SpaceRosterQuery & { excluding: string[]; people?: string[] },
  ): Promise<SpaceRosterPage<SpaceRosterRow> | null>;
  eventAnalytics(
    orgId: string,
    eventId: string,
    startsAt: Date,
  ): Promise<Omit<EventAnalytics, 'capacity'>>;
}
