// reporting/admin — ports.
import type { Actor } from '../../shared/actor.js';
import type {
  CommunityAnalytics,
  CourseAnalytics,
  EventAnalytics,
  OverviewStats,
  StudentAnalytics,
} from './model.js';

export interface AdminReportService {
  overview(actor: Actor): Promise<OverviewStats>;
  courseAnalytics(courseId: string, actor: Actor): Promise<CourseAnalytics>;
  studentAnalytics(id: string, actor: Actor): Promise<StudentAnalytics>;
  communityAnalytics(communityId: string, actor: Actor): Promise<CommunityAnalytics>;
  eventAnalytics(eventId: string, actor: Actor): Promise<EventAnalytics>;
}

export interface AdminReportRepository {
  overview(orgId: string): Promise<OverviewStats>;
  courseAnalytics(orgId: string, courseId: string): Promise<CourseAnalytics | null>;
  studentAnalytics(orgId: string, id: string): Promise<StudentAnalytics | null>;
  communityAnalytics(orgId: string, communityId: string): Promise<CommunityAnalytics | null>;
  eventAnalytics(
    orgId: string,
    eventId: string,
    startsAt: Date,
  ): Promise<Omit<EventAnalytics, 'capacity'>>;
}
