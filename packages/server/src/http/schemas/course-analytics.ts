// Per-course analytics resource schemas.
import type { CourseLearner as DomainCourseLearner } from '@headless-lms/core/reporting/admin';
import { z } from 'zod';
import { OrgUserProfileSchema, PageQuery, paginated, type Matches } from './shared.js';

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
  enrolled: z.number().int(),
  started: z.number().int(),
  completed: z.number().int(),
  avgProgress: z.number().int(),
  activities: z.array(CourseActivityEngagement),
});
export type CourseAnalytics = z.infer<typeof CourseAnalytics>;

export const CourseLearner = OrgUserProfileSchema.extend({
  email: z
    .string()
    .nullable()
    .describe("An invited person's email is the one on the organization's own invite."),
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
export const CourseLearnersQuery = PageQuery.extend({
  search: z.string().trim().optional(),
  status: LearnerGrantStatus.optional().describe('Only learners whose grant has this status.'),
  sort: z
    .enum([
      'name',
      '-name',
      'grantedAt',
      '-grantedAt',
      'lastActivityAt',
      '-lastActivityAt',
      'progress',
      '-progress',
    ])
    .optional()
    .describe(
      'Sort field, `-` for descending. Defaults to name. Learners without activity sort last.',
    ),
});
export const CourseLearnersPage = paginated(CourseLearner).extend({
  counts: z
    .object({ active: z.number().int(), expired: z.number().int(), revoked: z.number().int() })
    .describe('Learners per grant status among those the search matches, whatever `status` is.'),
});
