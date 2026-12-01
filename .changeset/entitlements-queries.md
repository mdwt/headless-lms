---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

Grants, event attendees, course learners and the enrollment series are read through entitlements queries, and an event is granted and revoked like any other content.

**Added**

- `listEnrollmentSeries`, `GET /api/entitlements/series`: the grants made per UTC day for the last `days` days (1 to 365, default 30), as an array of `date` (`YYYY-MM-DD`) and `count`, a point for every day. Without `contentId` it counts every grant of the organization and needs `analytics:read`. With `contentId` it counts the grants that open that course, download, community or event, to it or to a bundle that holds it now, and needs `progress:read` on it; 404 for an id the organization does not have. A grant counts on the day it was made or last made active again, whatever its status now.

**Reshaped**

- `listEntitlements`, `GET /api/entitlements`: each row has `orgId`, `id`, `orgUserId`, `bundleId`, `contentId`, `status`, `source`, `grantedAt`, `expiresAt`, `revokedAt`, `createdAt`, `updatedAt`, `firstName`, `lastName`, `email`, `image` and `target` (`type`, `id`, `title`). `status` is now the status as it reads at the time of the request, `active`, `expired` or `revoked`; it was the stored `active` or `revoked`. `image` and `target.id` are new. The query takes `bundleId`, and `sort` takes `grantedAt`, `expiresAt`, `status`, `source`, `firstName`, `lastName`, `email` and `contentTitle`, each with `-` for descending; another value is a 400. A caller who holds `progress:read` on the item in `contentId` but not `access:read` gets an empty page when the item is not a course; that was a 403.
- `listCourseLearners`, `GET /api/courses/:courseId/learners`: the same fields as before (`id`, `firstName`, `lastName`, `email`, `image`, `status`, `source`, `grantedAt`, `expiresAt`, `revokedAt`, `totalActivities`, `completedActivities`, `progress`, `lastActivityAt`, `completedAt`, and `counts` on the page). The dates are date-times. The `name` sort is first name, then last name, then email.
- `listEventAttendees`, `GET /api/events/:eventId/attendees`: the same fields as before (`orgUserId`, `name`, `avatarUrl`, `source`, `grantedAt`).
- `grantEntitlement`, `POST /api/entitlements`, and `revokeEntitlement`, `POST /api/entitlements/revoke`, are the one way to grant and revoke an event: a person's own `orgUserId` registers them or cancels their registration, another id adds or removes an attendee. Their request and response are unchanged.

**Removed**

- `getEnrollmentSeries`, `GET /api/overview/enrollments`, and `getCourseEnrollmentSeries`, `GET /api/courses/:id/analytics/enrollments`. Use `listEnrollmentSeries`, with `contentId` for one course. The course series now also counts grants to a bundle that holds the course.
- `addEventAttendee`, `POST /api/events/:eventId/attendees`, and `registerForEvent`, `POST /api/member/events/:eventId/register`. Use `grantEntitlement` with the event id as `contentId`.
- `removeEventAttendee`, `DELETE /api/events/:eventId/attendees/:orgUserId`, and `cancelEventRegistration`, `POST /api/member/events/:eventId/unregister`. Use `revokeEntitlement` with the event id as `contentId`.

**MCP tools**

- `list_access` returns the reshaped grant rows and takes `bundleId` and the sort keys above.
- `get_enrollment_trend` takes an optional `contentId` and returns `series`. Removed `get_course_enrollment_trend`; pass `contentId`.
- Removed `add_event_attendee` and `remove_event_attendee`; use `grant_access` and `revoke_access` with the event id as `contentId`.
- `list_access`, `grant_access`, `revoke_access`, `get_enrollment_trend`, `list_course_learners` and `list_event_attendees` declare their output.

**For code built on the packages**

- `@headless-lms/core/entitlements` exports `EntitlementsQueries`, `entitlementsQueryAccess` and `GrantsScope`. `@headless-lms/core/schemas` exports `grantStatusSchema`, `entitlementSortSchema`, `entitlementTargetTypeSchema`, `courseLearnerSchema`, `courseLearnerSortSchema`, `courseLearnersQuerySchema`, `courseLearnerCountsSchema`, `courseLearnersPageSchema`, `eventAttendeesQuerySchema`, `enrollmentPointSchema` and `enrollmentSeriesQuerySchema`, with their types in `@headless-lms/core/types`. `entitlementTargetSchema` has `id`.
- `@headless-lms/adapter-db` exports `DrizzleEntitlementsQueries`. The server's container has `queries.entitlements`.
- `EntitlementsService` no longer has `list`, and `EntitlementsServiceParams` no longer takes `people`. `grant` and `revoke` no longer take `contentType`. `EntitlementsRepository` no longer has `list`, and `lockGrant` is replaced by `lockActiveGrant`, which locks the grant and returns it only while it is active. The types `GrantsQuery` and `PeopleReader` are gone from `@headless-lms/core/entitlements`.
- `AdminReportService` no longer has `enrollments`, `courseEnrollments`, `courseLearners` and `eventAttendees`, and `AdminReportServiceParams` no longer takes `fileUrls`. `MemberReportService` no longer has `eventAttendees`. The reporting types `CourseLearner`, `CourseLearnerRow`, `CourseLearnerSort`, `CourseLearnersPage`, `CourseLearnersQuery`, `LearnerGrantStatus`, `EnrollmentPoint`, `CourseEnrollmentPoint` and `EventAttendeeRow` are gone; `CourseLearner`, `CourseLearnerSort`, `CourseLearnersPage`, `CourseLearnersQuery` and `EnrollmentPoint` are exported from `@headless-lms/core/types`.
- `OrgRoleSet` no longer has `holds`, and its `defaults` are the full role definitions.
