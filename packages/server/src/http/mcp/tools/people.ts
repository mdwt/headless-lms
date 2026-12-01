import { z } from 'zod';
import {
  CourseIdPathParam,
  CourseLearnersPage,
  CourseLearnersQuery,
  EnrollmentSeries,
  EnrollmentSeriesQuery,
  Entitlement,
  EntitlementsPage,
  EntitlementsQuery,
  GrantEntitlement,
  RevokeEntitlement,
  StudentIdParam,
} from '../../schemas/index.js';
import { defineTool, noInput, type Tool } from '../tool.js';

export const peopleTools: Tool[] = [
  defineTool({
    name: 'list_access',
    title: 'List access',
    description:
      "Search and page through grants: who has access to what. Each grant comes with its status now (active, expired or revoked), source and dates, the holder's name, email and photo, and target: the type, id and title of the course, download, community, event or bundle it is to. Search by holder name or email or by the target's title. Filter by orgUserId, contentId (grants to that item, not to a bundle that holds it), bundleId, type, status or source. Sort by grantedAt, expiresAt, status, source, firstName, lastName, email or contentTitle, with - in front for descending; newest first by default. Needs access:read, or progress:read on the course named in contentId; holder names need people:read or that progress:read.",
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: EntitlementsQuery,
    output: EntitlementsPage,
    call: (input, { container, caller }) =>
      container.queries.entitlements.listGrants(input, caller.actor),
  }),
  defineTool({
    name: 'grant_access',
    title: 'Grant access',
    description:
      "Give a person (orgUserId) access to one course, download, community or event (contentId) or to a bundle (bundleId), never both. expiresAt is a date-time, or null for no expiry. Granting an event adds the person as an attendee: the event must be published, not ended and not full; the caller's own orgUserId registers them, which needs a public event that has not started. Granting again makes a revoked or expired grant active. Returns the grant.",
    kind: 'write',
    idempotent: false,
    openWorld: false,
    input: GrantEntitlement,
    output: Entitlement,
    call: (input, { container, caller }) => container.entitlements.grant(input, caller.actor),
  }),
  defineTool({
    name: 'revoke_access',
    title: 'Revoke access',
    description:
      "Revoke a person's grant to one course, download, community or event (contentId) or to a bundle (bundleId), never both. Revoking a grant to an event removes the attendee and frees the place. Access through another grant, such as a bundle that holds the item, stays. grant_access makes it active again. Returns the revoked grant.",
    kind: 'destructive',
    idempotent: false,
    openWorld: false,
    input: RevokeEntitlement,
    output: Entitlement,
    call: (input, { container, caller }) => container.entitlements.revoke(input, caller.actor),
  }),
  defineTool({
    name: 'get_dashboard',
    title: 'Get dashboard',
    description:
      'Published and draft course counts, active students, and access grants expiring soon.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: noInput,
    call: (_input, { container, caller }) => container.reporting.admin.overview(caller.actor),
  }),
  defineTool({
    name: 'get_enrollment_trend',
    title: 'Get enrollment trend',
    description:
      'Grants made per day for the last days (default 30, at most 365), one point per UTC day, days without a grant included. Without contentId: every grant of the organization, which needs analytics:read. With contentId: only the grants that open that course, download, community or event, to it or to a bundle that holds it, which needs progress:read on it. A grant made active again counts on that day.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: EnrollmentSeriesQuery,
    output: z.object({ series: EnrollmentSeries }),
    call: async (input, { container, caller }) => ({
      series: await container.queries.entitlements.listEnrollmentSeries(input, caller.actor),
    }),
  }),
  defineTool({
    name: 'get_course_analytics',
    title: 'Get course analytics',
    description:
      'Enrolled, started and completed counts, average progress and per-activity engagement for one course.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: CourseIdPathParam,
    call: ({ courseId }, { container, caller }) =>
      container.reporting.admin.courseAnalytics(courseId, caller.actor),
  }),
  defineTool({
    name: 'list_course_learners',
    title: 'List course learners',
    description:
      "Page through a course's learners: everyone a grant opens the course to, directly or through a bundle, active or not. Each learner comes with their name, email and photo, the status, source and dates of their grant, and their progress: published activities, completed activities, percentage, last activity and completion date. counts has the learners per grant status among those the search matches. Search by name or email, filter by status, sort by name, grantedAt, lastActivityAt or progress with - in front for descending. Needs progress:read on the course.",
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: CourseLearnersQuery.extend(CourseIdPathParam.shape),
    output: CourseLearnersPage,
    call: ({ courseId, ...query }, { container, caller }) =>
      container.queries.entitlements.listCourseLearners(courseId, query, caller.actor),
  }),
  defineTool({
    name: 'get_student_analytics',
    title: 'Get student analytics',
    description:
      "One student's enrolled, started and completed counts, average progress and progress in each course.",
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: StudentIdParam,
    call: ({ id }, { container, caller }) =>
      container.reporting.admin.studentAnalytics(id, caller.actor),
  }),
];
