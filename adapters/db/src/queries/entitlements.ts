import type {
  EnrollmentSeriesScope,
  EntitlementsQueries,
  EntitlementScope,
  EntitlementsScope,
} from "@headless-lms/core/entitlements";
import type { FileUrls } from "@headless-lms/core/assets";
import type { OrgRoleSet } from "@headless-lms/core/organizations";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type {
  CommunityMemberContact,
  CommunityMemberDetail,
  CommunityMemberListItem,
  CommunityMembersQuery,
  CourseLearnersPage,
  CourseLearnersQuery,
  EnrollmentPoint,
  EnrollmentSeriesQuery,
  EntitlementDetail,
  EntitlementListItem,
  EntitlementsQuery,
  EventAnalytics,
  EventAttendee,
  EventAttendeesQuery,
  Page,
  SpaceMemberContactsPage,
  SpaceMemberDetail,
  SpaceMembersPage,
  SpaceMembersQuery,
} from "@headless-lms/core/types";
import type { CommunityScope } from "@headless-lms/core/shared/queries";
import type { QueryDb } from "./db.js";
import { listEventAttendees } from "./entitlements/attendees.js";
import {
  getCommunityMember,
  listCommunityMemberContacts,
  listCommunityMembers,
} from "./entitlements/community-members.js";
import { getEventAnalytics } from "./entitlements/event-analytics.js";
import { getEntitlement, listEntitlements } from "./entitlements/grants.js";
import { listCourseLearners } from "./entitlements/learners.js";
import { listEnrollmentSeries } from "./entitlements/series.js";
import {
  getSpaceMember,
  listSpaceMemberContacts,
  listSpaceMembers,
} from "./entitlements/space-members.js";
import { translateDbErrors } from "../sql/pg-errors.js";

export interface EntitlementsQueryPorts {
  fileUrls: Pick<FileUrls, "publicImage">;
  roles: OrgRoleSet;
}

export class DrizzleEntitlementsQueries implements EntitlementsQueries {
  constructor(
    private readonly db: QueryDb,
    private readonly ports: EntitlementsQueryPorts,
  ) {}

  listEntitlements(query: EntitlementsQuery, scope: EntitlementsScope): Promise<Page<EntitlementListItem>> {
    return listEntitlements(this.db, this.ports, query, scope);
  }

  getEntitlement(grantId: string, scope: EntitlementScope): Promise<EntitlementDetail> {
    return getEntitlement(this.db, this.ports, grantId, scope);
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
    scope: EnrollmentSeriesScope,
  ): Promise<EnrollmentPoint[]> {
    return listEnrollmentSeries(this.db, query, scope);
  }

  listCommunityMembers(
    communityId: string,
    query: CommunityMembersQuery,
    scope: CommunityScope,
  ): Promise<Page<CommunityMemberListItem>> {
    return listCommunityMembers(this.db, this.ports, communityId, query, scope);
  }

  listCommunityMemberContacts(
    communityId: string,
    query: CommunityMembersQuery,
    scope: CommunityScope,
  ): Promise<Page<CommunityMemberContact>> {
    return listCommunityMemberContacts(this.db, this.ports, communityId, query, scope);
  }

  getCommunityMember(
    communityId: string,
    orgUserId: string,
    scope: CommunityScope,
  ): Promise<CommunityMemberDetail> {
    return getCommunityMember(this.db, this.ports, communityId, orgUserId, scope);
  }

  listSpaceMemberContacts(
    spaceId: string,
    query: SpaceMembersQuery,
    scope: CommunityScope,
  ): Promise<SpaceMemberContactsPage> {
    return listSpaceMemberContacts(this.db, this.ports, spaceId, query, scope);
  }

  listSpaceMembers(
    spaceId: string,
    query: SpaceMembersQuery,
    scope: CommunityScope,
  ): Promise<SpaceMembersPage> {
    return listSpaceMembers(this.db, this.ports, spaceId, query, scope);
  }

  getSpaceMember(
    spaceId: string,
    orgUserId: string,
    scope: CommunityScope,
  ): Promise<SpaceMemberDetail> {
    return getSpaceMember(this.db, this.ports, spaceId, orgUserId, scope);
  }

  getEventAnalytics(eventId: string, scope: QueryScope): Promise<EventAnalytics> {
    return getEventAnalytics(this.db, eventId, scope);
  }
}

translateDbErrors(DrizzleEntitlementsQueries);
