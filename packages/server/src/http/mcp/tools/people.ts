import {
  CourseIdPathParam,
  CourseLearnersQuery,
  CreateInvite,
  EnrollmentSeriesQuery,
  EntitlementsQuery,
  GrantEntitlement,
  Invite,
  RevokeEntitlement,
  StudentIdParam,
  StudentsQuery,
} from '../../schemas/index.js';
import { defineTool, noInput, type Tool } from '../tool.js';

export const peopleTools: Tool[] = [
  defineTool({
    name: 'list_students',
    title: 'List students',
    description:
      'Search and page through the students with their access count, average progress, status and last activity.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: StudentsQuery,
    call: (input, { container, caller }) =>
      container.organizations.listStudents(input, caller.actor),
  }),
  defineTool({
    name: 'invite_student',
    title: 'Invite student',
    description:
      'Invite someone by email as a student. They exist as an invited student at once. sendEmail false skips the email.',
    kind: 'write',
    idempotent: false,
    openWorld: true,
    input: CreateInvite.omit({ roleKey: true }),
    output: Invite,
    call: (input, { container, caller }) =>
      container.organizations.createInvite(input, caller.actor, caller.userId),
  }),
  defineTool({
    name: 'list_access',
    title: 'List access',
    description:
      'The access grants as they are stored. Filter by student (orgUserId), product (contentId, direct grants only), bundle (bundleId), status or source.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: EntitlementsQuery,
    call: (input, { container, caller }) => container.entitlements.list(input, caller.actor),
  }),
  defineTool({
    name: 'grant_access',
    title: 'Grant access',
    description:
      'Give a student access to one course, download, community or event (contentId) or to a bundle (bundleId), never both. expiresAt is a date-time, or null for no expiry.',
    kind: 'write',
    idempotent: false,
    openWorld: false,
    input: GrantEntitlement,
    call: (input, { container, caller }) => container.entitlements.grant(input, caller.actor),
  }),
  defineTool({
    name: 'revoke_access',
    title: 'Revoke access',
    description:
      "Revoke a student's direct grant to one course, download, community or event (contentId) or to a bundle (bundleId), never both. Access through a bundle stays. grant_access makes it active again.",
    kind: 'destructive',
    idempotent: false,
    openWorld: false,
    input: RevokeEntitlement,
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
      'Daily enrollments across the organization for the last days (default 30, at most 365).',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: EnrollmentSeriesQuery,
    call: ({ days }, { container, caller }) =>
      container.reporting.admin.enrollments(days, caller.actor),
  }),
  defineTool({
    name: 'get_course_analytics',
    title: 'Get course analytics',
    description:
      'Started and completed counts, average progress and per-activity engagement for one course. The learners per grant status are on get_course_summary.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: CourseIdPathParam,
    call: ({ courseId }, { container, caller }) =>
      container.reporting.admin.courseAnalytics(courseId, caller.actor),
  }),
  defineTool({
    name: 'get_course_summary',
    title: 'Get course summary',
    description:
      "One course's learners per grant status (active, expired, revoked; needs progress:read) and comments per status (pending, published, removed, reported; needs courses:moderate). A part the caller cannot read is null.",
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: CourseIdPathParam,
    call: ({ courseId }, { container, caller }) =>
      container.reporting.admin.courseSummary(courseId, caller.actor),
  }),
  defineTool({
    name: 'list_course_learners',
    title: 'List course learners',
    description:
      "Page through a course's learners: everyone with a grant that opens it, directly or through a bundle, active or not, with that grant and their progress. Search by name or email; filter by grant status; sort by name, email, grantedAt, lastActivityAt or progress. Needs people:read, access:read, and courses:read and progress:read on the course.",
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: CourseLearnersQuery.extend(CourseIdPathParam.shape),
    call: ({ courseId, ...query }, { container, caller }) =>
      container.reporting.admin.courseLearners(courseId, query, caller.actor),
  }),
  defineTool({
    name: 'get_course_enrollment_trend',
    title: 'Get course enrollment trend',
    description: 'Daily enrollments in one course for the last days (default 30, at most 365).',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: EnrollmentSeriesQuery.extend(CourseIdPathParam.shape),
    call: ({ courseId, days }, { container, caller }) =>
      container.reporting.admin.courseEnrollments(courseId, days, caller.actor),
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
