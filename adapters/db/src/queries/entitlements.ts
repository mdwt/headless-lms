import type {
  CommunityPeopleScope,
  EntitlementsQueries,
  GrantScope,
  GrantsScope,
} from "@headless-lms/core/entitlements";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type {
  CommunityMemberListItem,
  CommunityMembersQuery,
  CourseLearnersPage,
  CourseLearnersQuery,
  EnrollmentPoint,
  EnrollmentSeriesQuery,
  EntitlementListItem,
  EntitlementsQuery,
  EventAnalytics,
  EventAttendee,
  EventAttendeesQuery,
  Page,
  SpaceMemberDetail,
  SpaceMembersPage,
  SpaceMembersQuery,
} from "@headless-lms/core/types";
import type { QueryDb } from "./db.js";
import { listEventAttendees } from "./entitlements/attendees.js";
import { listCommunityMembers } from "./entitlements/community-members.js";
import { getEventAnalytics } from "./entitlements/event-analytics.js";
import { getGrant, listGrants, type EntitlementsQueryPorts } from "./entitlements/grants.js";
import { listCourseLearners } from "./entitlements/learners.js";
import { listEnrollmentSeries } from "./entitlements/series.js";
import { getSpaceMember, listSpaceMembers } from "./entitlements/space-members.js";

export type { EntitlementsQueryPorts } from "./entitlements/grants.js";

export class DrizzleEntitlementsQueries implements EntitlementsQueries {
  constructor(
    private readonly db: QueryDb,
    private readonly ports: EntitlementsQueryPorts,
  ) {}

  listGrants(query: EntitlementsQuery, scope: GrantsScope): Promise<Page<EntitlementListItem>> {
    return listGrants(this.db, this.ports, query, scope);
  }

  getGrant(grantId: string, scope: GrantScope): Promise<EntitlementListItem> {
    return getGrant(this.db, this.ports, grantId, scope);
  }

  listEventAttendees(
    eventId: string,
    query: EventAttendeesQuery,
    scope: QueryScope,
  ): Promise<Page<EventAttendee>> {
    return listEventAttendees(this.db, this.ports, eventId, query, scope);
  }

  listCourseLearners(
    courseId: string,
    query: CourseLearnersQuery,
    scope: QueryScope,
  ): Promise<CourseLearnersPage> {
    return listCourseLearners(this.db, this.ports, courseId, query, scope);
  }

  listEnrollmentSeries(
    query: EnrollmentSeriesQuery,
    scope: QueryScope,
  ): Promise<EnrollmentPoint[]> {
    return listEnrollmentSeries(this.db, query, scope);
  }

  listCommunityMembers(
    communityId: string,
    query: CommunityMembersQuery,
    scope: CommunityPeopleScope,
  ): Promise<Page<CommunityMemberListItem>> {
    return listCommunityMembers(this.db, this.ports, communityId, query, scope);
  }

  listSpaceMembers(
    communityId: string,
    spaceId: string,
    query: SpaceMembersQuery,
    scope: CommunityPeopleScope,
  ): Promise<SpaceMembersPage> {
    return listSpaceMembers(this.db, this.ports, communityId, spaceId, query, scope);
  }

  getSpaceMember(
    communityId: string,
    spaceId: string,
    orgUserId: string,
    scope: CommunityPeopleScope,
  ): Promise<SpaceMemberDetail> {
    return getSpaceMember(this.db, this.ports, communityId, spaceId, orgUserId, scope);
  }

  getEventAnalytics(eventId: string, scope: QueryScope): Promise<EventAnalytics> {
    return getEventAnalytics(this.db, eventId, scope);
  }
}
