import { z } from 'zod';
import {
  CourseAnalytics,
  CourseIdPathParam,
  CourseLearnersPage,
  CourseLearnersQuery,
  EnrollmentSeries,
  EnrollmentSeriesQuery,
  Entitlement,
  EntitlementsPage,
  EntitlementsQuery,
  GrantEntitlement,
  OrgUserIdParam,
  Overview,
  PersonProgress,
  RevokeEntitlement,
} from '../../schemas/index.js';
import { defineTool, noInput, type Tool } from '../tool.js';

export const peopleTools: Tool[] = [
  defineTool({
    name: 'list_entitlements',
    title: 'List access',
    description:
      "Search and page through grants: who has access to what. Each grant comes with its status now (active, expired or revoked), source and dates, the holder's name, email and photo, and target: the type, id and title of the course, download, community, event or bundle it is to. Search by holder name or email or by the target's title. Filter by orgUserId, contentId (grants to that item, not to a bundle that holds it), bundleId, type, status, source or expiresBefore (grants that end at or before that date-time). Sort by grantedAt, expiresAt, status, source, firstName, lastName, email or contentTitle, with - in front for descending; newest first by default. Needs access:read and people:read; without them, the item's people permission on the item named in contentId (progress:read on a course, events:read on an event, communities:moderate on a community, held by a member of it) opens the grants to that item.",
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: EntitlementsQuery,
    output: EntitlementsPage,
    call: (input, { container, caller }) =>
      container.queries.entitlements.listEntitlements(input, caller.actor),
  }),
  defineTool({
    name: 'grant_entitlement',
    title: 'Grant access',
    description:
      "Give a person (orgUserId) access to one course, download, community or event (contentId) or to a bundle (bundleId), never both. Needs access:write. expiresAt is a date-time, or null for no expiry. Granting an event adds the person as an attendee: the event must be published, not ended and not full; the caller's own orgUserId registers them, which needs a public event that has not started. Granting again makes a revoked or expired grant active. Returns the grant as list_entitlements reads it: its status, holder and target.",
    kind: 'write',
    idempotent: false,
    openWorld: false,
    input: GrantEntitlement,
    output: Entitlement,
    call: async (input, { container, caller }) => {
      const granted = await container.entitlements.grant(input, caller.actor);
      return container.queries.entitlements.getEntitlement(granted.id, caller.actor);
    },
  }),
  defineTool({
    name: 'revoke_entitlement',
    title: 'Revoke access',
    description:
      "Revoke a person's grant to one course, download, community or event (contentId) or to a bundle (bundleId), never both. Needs access:write. Revoking a grant to an event removes the attendee and frees the place. Access through another grant, such as a bundle that holds the item, stays. grant_entitlement makes it active again. Returns the revoked grant as list_entitlements reads it.",
    kind: 'destructive',
    idempotent: false,
    openWorld: false,
    input: RevokeEntitlement,
    output: Entitlement,
    call: async (input, { container, caller }) => {
      const revoked = await container.entitlements.revoke(input, caller.actor);
      return container.queries.entitlements.getEntitlement(revoked.id, caller.actor);
    },
  }),
  defineTool({
    name: 'get_overview',
    title: 'Get overview',
    description:
      "The organization's overview figures: published courses, draft courses, people an active grant opens at least one content item to, active grants that expire within the next 14 days, and published events that have not ended. Needs analytics:read.",
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: noInput,
    output: Overview,
    call: (_input, { container, caller }) => container.queries.reporting.getOverview(caller.actor),
  }),
  defineTool({
    name: 'list_enrollment_series',
    title: 'Get enrollment trend',
    description:
      'Grants made per day for the last days (default 30, at most 365), one point per UTC day, days without a grant included. Without contentId: every grant of the organization, which needs analytics:read. With contentId: only the grants that open that course, download, community or event, to it or to a bundle that holds it, which needs the people permission of that item: progress:read on a course, events:read on an event, communities:moderate on a community, held by a member of it (a download is refused). A grant made active again counts on that day.',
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
      'The figures of one course over the people enrolled in it now, everyone an active grant opens it to, directly or through a bundle: how many are enrolled, how many opened a published activity, how many completed the course and their average progress percentage. activities has one entry per published activity in course order, with its title, its module and how many enrolled people opened and completed it. Needs progress:read on the course.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: CourseIdPathParam,
    output: CourseAnalytics,
    call: ({ courseId }, { container, caller }) =>
      container.queries.progress.getCourseAnalytics(courseId, caller.actor),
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
    name: 'get_person_progress',
    title: 'Get person progress',
    description:
      "One person's progress in each course an active grant opens to them, directly or through a bundle: the course's title, its published activities, how many they completed, the percentage, and when they started, were last active and completed it, by course title. enrolled, started and completed count those courses and avgProgress is the mean of their percentages. Needs people:read.",
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: OrgUserIdParam,
    output: PersonProgress,
    call: ({ orgUserId }, { container, caller }) =>
      container.queries.progress.getPersonProgress(orgUserId, caller.actor),
  }),
];
