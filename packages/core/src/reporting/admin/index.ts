// reporting/admin — public surface.
export { AdminReportServiceImpl } from './service.js';
export type { AdminReportServiceParams } from './service.js';
export type { AdminReportService, AdminReportRepository } from './ports.js';
export type {
  CommunityAnalytics,
  CourseActivityEngagement,
  CourseAnalytics,
  EventAnalytics,
  OverviewStats,
  StudentAnalytics,
  StudentCourseProgress,
} from './model.js';
