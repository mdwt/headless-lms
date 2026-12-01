---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

A person's progress, course and event analytics, the overview and community analytics are read through queries, each from one SQL statement. Progress counts an activity unless its settings say `published: false`, and the percent is completed published activities over all published activities, rounded and capped at 100, everywhere it appears: course progress, person progress, course analytics, the course learner list and `avgProgress` on a person.

**Added**

- `getPersonProgress`, `GET /api/organizations/people/:orgUserId/progress` (needs `people:read`): `orgUserId`, `enrolled`, `started`, `completed`, `avgProgress` and `courses`, one row per course an active grant opens to the person, by title: `courseId`, `title`, `totalActivities`, `completedActivities`, `progress`, `startedAt`, `lastActivityAt`, `completedAt`. Dates are date-times. 404 for a person the organization does not have.

**Reshaped**

- `getCourseProgress` (was `getMemberCourseProgress`), `GET /api/member/courses/:courseId/progress`: `courseId`, `totalActivities`, `completedActivities`, `progress`, `startedAt`, `lastActivityAt`, `completedAt` and `activities`, one entry per published activity in course order with `activityId`, `moduleId`, `status` (`not-started`, `in-progress` or `completed`), `startedAt`, `completedAt` and `position` (what the player last reported, or null). The `activities` and `positions` maps, `percent` and `completed` are gone. A caller who holds `courses:read` on the course gets it whatever its status, an unpublished course included; anyone else gets it only while it is published and an active grant opens it.
- `getCourseAnalytics`, `GET /api/courses/:id/analytics`, now tagged Progress: adds `courseId`; `enrolled`, `started`, `completed`, `avgProgress` and `activities` (`activityId`, `title`, `moduleId`, `moduleTitle`, `started`, `completed`) as before, read in one statement.
- `getEventAnalytics`, `GET /api/events/:eventId/analytics`: `eventId`, `attendees`, `bySource` (`self`, `manual`, `automation`, `bundle`), `revoked`, `grantsOverTime` (`date`, `count`). `capacity` is gone; read `settings.capacity` on the event.
- `getOverview`, `GET /api/overview`: `publishedCourses`, `draftCourses`, `peopleWithAccess` (was `activeStudents`: people an active grant opens at least one content item to), `grantsExpiringSoon` (was `expiringSoon`: active grants expiring within 14 days), `upcomingEvents`.
- `getCommunityAnalytics`, `GET /api/communities/:communityId/analytics`: `communityId`, `memberCount`, `activeMembers`, `messagesSent`, `flagsRaised`, `flagsResolved`, `grantsLapsed`, `grantsRenewed`. `postsPerSpace` and `commentsPerPost` are gone; a post carries its comment count.

**Removed**

- `getStudentAnalytics`, `GET /api/students/:id/analytics`. Use `getPersonProgress`.

**MCP tools**

- `get_dashboard` is renamed `get_overview` and returns the reshaped overview.
- `get_student_analytics` is replaced by `get_person_progress`, which takes `orgUserId`.
- `get_course_analytics`, `get_event_analytics` and `get_community_analytics` return the reshaped figures. All five declare their output.

**For code built on the packages**

- `@headless-lms/core/progress` exports `ProgressQueries`, `progressQueryAccess` and `OwnProgressScope`. `@headless-lms/core/reporting` exports `ReportingQueries` and `reportingQueryAccess`. `EntitlementsQueries` has `getEventAnalytics`.
- `@headless-lms/core/schemas` exports `activityProgressStatusSchema`, `activityProgressSchema`, `courseProgressSchema`, `personCourseProgressSchema`, `personProgressSchema`, `courseActivityEngagementSchema`, `courseAnalyticsSchema`, `overviewSchema` and `communityAnalyticsSchema`, with their types in `@headless-lms/core/types`. `eventAnalyticsSchema` has `eventId` and no `capacity`.
- `@headless-lms/adapter-db` exports `DrizzleProgressQueries` and `DrizzleReportingQueries`. The server's container has `queries.progress` and `queries.reporting`.
- `CourseManagementService` has `findActivityCourseStructure`, which returns the course status, the activity's completion setting and the published activity ids by module. `ProgressService` no longer has `get` and `listByTargets`, `ProgressServiceParams` no longer takes `repo`, and `CourseReader` is `findActivityCourseStructure` only.
- `AdminReportService` and `AdminReportRepository` no longer have `overview`, `courseAnalytics`, `studentAnalytics`, `communityAnalytics` and `eventAnalytics`, and `AdminReportServiceParams` no longer takes `events`. `MemberReportService` no longer has `courseProgress`, and `MemberReportServiceParams` no longer takes `progress`. The reporting types `OverviewStats`, `CourseAnalytics`, `CourseActivityEngagement`, `StudentAnalytics`, `StudentCourseProgress`, `CommunityAnalytics`, `EventAnalytics` and `CourseProgressView` are gone from the reporting entry points.
