import type { EntitlementsQueries, GrantsScope } from "@headless-lms/core/entitlements";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type {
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
} from "@headless-lms/core/types";
import type { QueryDb } from "./db.js";
import { listEventAttendees } from "./entitlements/attendees.js";
import { getEventAnalytics } from "./entitlements/event-analytics.js";
import { listGrants, type EntitlementsQueryPorts } from "./entitlements/grants.js";
import { listCourseLearners } from "./entitlements/learners.js";
import { listEnrollmentSeries } from "./entitlements/series.js";

export type { EntitlementsQueryPorts } from "./entitlements/grants.js";

export class DrizzleEntitlementsQueries implements EntitlementsQueries {
  constructor(
    private readonly db: QueryDb,
    private readonly ports: EntitlementsQueryPorts,
  ) {}

  listGrants(query: EntitlementsQuery, scope: GrantsScope): Promise<Page<EntitlementListItem>> {
    return listGrants(this.db, this.ports, query, scope);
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

  getEventAnalytics(eventId: string, scope: QueryScope): Promise<EventAnalytics> {
    return getEventAnalytics(this.db, eventId, scope);
  }
}
