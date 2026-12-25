// Per-course analytics resource schemas.
import type { CourseLearnersQuery as DomainCourseLearnersQuery } from '@headless-lms/core/types';
import {
  courseLearnerSchema,
  courseLearnerSortSchema,
  courseLearnersPageSchema,
  grantStatusSchema,
} from '@headless-lms/core/schemas';
import { z } from 'zod';
import { PageQuery, type Matches } from './shared.js';

export const CourseLearner = courseLearnerSchema;
export type CourseLearner = z.infer<typeof CourseLearner>;

export const CourseLearnersQuery = PageQuery.extend({
  search: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe(
      "Keeps learners whose first name, last name, full name, display name or email contains this text, ignoring case. An invited person matches only on the name and the email of the organization's invite.",
    ),
  status: grantStatusSchema
    .optional()
    .describe('Keeps learners whose grant has this status: `active`, `expired` or `revoked`.'),
  sort: courseLearnerSortSchema
    .optional()
    .describe(
      'Sort key, with `-` in front for descending; `name` when absent. `name`: first name, then last name, then email, people without a name last. `grantedAt`: when their grant was made. `lastActivityAt`: when their progress last changed, learners without activity last. `progress`: completed activities.',
    ),
});
export type CourseLearnersQuery = z.infer<typeof CourseLearnersQuery>;
type _CourseLearnersQueryMatches = Matches<DomainCourseLearnersQuery, CourseLearnersQuery>;

export const CourseLearnersPage = courseLearnersPageSchema;
export type CourseLearnersPage = z.infer<typeof CourseLearnersPage>;
