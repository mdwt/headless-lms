// reporting/admin — public surface.
export { AdminReportServiceImpl } from './service.js';
export type { AdminReportServiceParams } from './service.js';
export { COURSE_LEARNER_SORTS } from './model.js';
export type {
  AdminReportService,
  AdminReportRepository,
  CommentCountsReader,
  ModerationCountsReader,
} from './ports.js';
export type {
  CommentCounts,
  CommunityAnalytics,
  CommunityModerationCounts,
  CommunitySummary,
  CourseActivityEngagement,
  CourseAnalytics,
  CourseEnrollmentPoint,
  CourseLearner,
  CourseLearnerSort,
  CourseLearnersQuery,
  CourseSummary,
  DownloadFileTotals,
  DownloadSummary,
  EnrollmentPoint,
  EventAnalytics,
  LearnerGrantStatus,
  OverviewStats,
  Page,
  SpaceModerationCounts,
  StudentAnalytics,
  StudentCourseProgress,
} from './model.js';
