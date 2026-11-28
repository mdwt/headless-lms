// reporting/admin — public surface.
export { AdminReportServiceImpl } from './service.js';
export type { AdminReportServiceParams } from './service.js';
export type {
  AdminReportService,
  AdminReportRepository,
  PermissionsReader,
  SpaceOpenersReader,
} from './ports.js';
export type {
  CommunityAnalytics,
  CommunityMember,
  CommunityMembersQuery,
  CourseActivityEngagement,
  CourseAnalytics,
  CourseEnrollmentPoint,
  CourseLearner,
  CourseLearnerSort,
  CourseLearnersPage,
  CourseLearnersQuery,
  EnrollmentPoint,
  EventAnalytics,
  EventAttendee,
  EventAttendeeRow,
  LearnerGrantStatus,
  OverviewStats,
  Page,
  SpacePlacementStatus,
  SpaceRosterEntry,
  SpaceRosterPage,
  SpaceRosterQuery,
  Student,
  StudentAnalytics,
  StudentCourseProgress,
  StudentItem,
  StudentRow,
  StudentsQuery,
} from './model.js';
