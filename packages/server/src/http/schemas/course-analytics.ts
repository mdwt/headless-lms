// Per-course analytics resource schemas.
import type { CourseSummary as DomainCourseSummary } from '@headless-lms/core/reporting/admin';
import {
  COURSE_LEARNER_SORTS,
  type CourseLearner as DomainCourseLearner,
} from '@headless-lms/core/entitlements';
import { z } from 'zod';
import { ListQuery, OrgUserProfileSchema, paginated, sortSchema, type Matches } from './shared.js';

export const CourseActivityEngagement = z.object({
  activityId: z.string(),
  title: z.string(),
  moduleId: z.string(),
  moduleTitle: z.string(),
  started: z.number().int(),
  completed: z.number().int(),
});
export type CourseActivityEngagement = z.infer<typeof CourseActivityEngagement>;

export const CourseAnalytics = z.object({
  started: z.number().int(),
  completed: z.number().int(),
  avgProgress: z.number().int(),
  activities: z.array(CourseActivityEngagement),
});
export type CourseAnalytics = z.infer<typeof CourseAnalytics>;

export const CourseLearner = OrgUserProfileSchema.extend({
  status: z
    .enum(['active', 'expired', 'revoked'])
    .describe('The status of the grant that opens the course to them.'),
  source: z.string().describe('Where the grant came from.'),
  grantedAt: z.string(),
  expiresAt: z.string().nullable(),
  revokedAt: z.string().nullable().describe('When the grant was revoked; null unless revoked.'),
  totalActivities: z.number().int().describe('Published activities in the course.'),
  completedActivities: z.number().int(),
  progress: z.number().int().describe('Completed published activities over the total, 0–100.'),
  lastActivityAt: z.string().nullable(),
  completedAt: z.string().nullable(),
});
type _CourseLearnerMatches = Matches<DomainCourseLearner, z.infer<typeof CourseLearner>> &
  Matches<z.infer<typeof CourseLearner>, DomainCourseLearner>;
const LearnerGrantStatus = z.enum(['active', 'expired', 'revoked']);
export const CourseLearnersQuery = ListQuery.extend({
  status: LearnerGrantStatus.optional().describe('Only learners whose grant has this status.'),
  sort: sortSchema(COURSE_LEARNER_SORTS)
    .optional()
    .describe(
      'Sort field, `-` for descending. Defaults to `name`. Learners without a name, and without activity on `lastActivityAt`, sort last.',
    ),
});
export const CourseLearnersPage = paginated(CourseLearner);

export const CourseSummary = z.object({
  learners: z
    .object({ active: z.number().int(), expired: z.number().int(), revoked: z.number().int() })
    .nullable()
    .describe('Learners per grant status. Null without `progress:read` on the course.'),
  comments: z
    .object({
      pending: z.number().int(),
      published: z.number().int(),
      removed: z.number().int(),
      reported: z.number().int(),
    })
    .nullable()
    .describe(
      'Comments on the course per status; `reported` counts comments with an open report. Null without `courses:moderate` on the course.',
    ),
});
type _CourseSummaryMatches = Matches<DomainCourseSummary, z.infer<typeof CourseSummary>> &
  Matches<z.infer<typeof CourseSummary>, DomainCourseSummary>;
