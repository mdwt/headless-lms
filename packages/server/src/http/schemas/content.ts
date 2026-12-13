// Content resource schemas (courses). The Course payload shape is owned by
// @headless-lms/core/schemas; route-local schemas define endpoint-only
// concerns such as defaults, params, and pagination envelopes.
import { z } from 'zod';
import type {
  ListContentQuery as DomainListContentQuery,
  ListCoursesQuery as DomainListCoursesQuery,
} from '@headless-lms/core/types';
import {
  contentListItemSchema,
  contentTypeSchema,
  courseDetailSchema,
  courseListItemSchema,
  courseSettingsSchema,
  courseProgressStateSchema,
  courseSortSchema,
  courseStatusSchema,
  idSchema,
} from '@headless-lms/core/schemas';
import { ListQuery, manyOf, paginated, queryBoolean, repeatedOf, type Matches } from './shared.js';

export const CourseStatus = courseStatusSchema;
export type CourseStatus = z.infer<typeof CourseStatus>;

export const CourseSettings = courseSettingsSchema;
export type CourseSettings = z.infer<typeof CourseSettings>;

export const PatchCourseSettings = CourseSettings.partial();
export type PatchCourseSettings = z.infer<typeof PatchCourseSettings>;

export const CourseListItem = courseListItemSchema;
export type CourseListItem = z.infer<typeof CourseListItem>;

export const CourseDetail = courseDetailSchema;
export type CourseDetail = z.infer<typeof CourseDetail>;

export const CreateCourse = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().max(5_000).default(''),
    category: z.string().trim().max(100).default(''),
  })
  .strict();
export type CreateCourse = z.infer<typeof CreateCourse>;

export const UpdateCourse = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(5_000).optional(),
    category: z.string().trim().max(100).optional(),
    status: CourseStatus.optional().describe(
      '`published` publishes the course, `draft` unpublishes it.',
    ),
    thumbnailAssetId: idSchema
      .nullable()
      .optional()
      .describe('A ready library image to use as the cover; null clears it.'),
    settings: PatchCourseSettings.optional().describe(
      'Merged into the current settings; settings left out keep their value.',
    ),
  })
  .strict();
export type UpdateCourse = z.infer<typeof UpdateCourse>;

export const CoursesQuery = ListQuery.extend({
  search: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe('Keeps courses whose title or category contains this text, ignoring case.'),
  sort: courseSortSchema
    .optional()
    .describe(
      "Sort key, with `-` in front for descending; `-createdAt` when absent. `title` and `category` sort by that text ignoring case, `slug` and `status` by that value, `createdAt` and `updatedAt` by that date. `progress` sorts by the caller's `progress.percent` and `lastActivityAt` by the caller's `progress.lastActivityAt`; courses without that value come last in both directions.",
    ),
  status: manyOf(CourseStatus)
    .optional()
    .describe(
      'Keeps courses with one of these statuses. Repeat the parameter or separate the values with commas.',
    ),
  category: repeatedOf(z.string().trim().max(100))
    .optional()
    .describe(
      'Keeps courses in exactly one of these categories. Repeat the parameter to keep several; a comma is part of a category.',
    ),
  granted: queryBoolean()
    .optional()
    .describe(
      '`true` keeps the published courses an active grant opens to the caller, directly or through a bundle. `false` keeps the others the caller can see.',
    ),
  permitted: queryBoolean()
    .optional()
    .describe(
      '`true` keeps the courses the caller holds `courses:read` on. `false` keeps the ones the caller sees only because a grant opens them.',
    ),
  progress: courseProgressStateSchema
    .optional()
    .describe(
      "Keeps the published courses a grant opens to the caller in this state of the caller's progress. `completed`: `progress.percent` is 100. `not_started`: no lesson completed or opened. `in_progress`: any other.",
    ),
});
export type CoursesQuery = z.infer<typeof CoursesQuery>;
type _CoursesQueryMatches = Matches<DomainListCoursesQuery, CoursesQuery>;

export const CoursesPage = paginated(CourseListItem);
export type CoursesPage = z.infer<typeof CoursesPage>;

export const ContentQuery = ListQuery.extend({
  search: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe('Keeps items whose title contains this text, ignoring case.'),
  sort: z
    .enum(['title', '-title'])
    .optional()
    .describe('By title, ignoring case; `-title` for Z to A. `title` when absent.'),
  type: z
    .string()
    .max(200)
    .transform((value) =>
      value
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part.length > 0),
    )
    .pipe(z.array(contentTypeSchema).min(1).max(4))
    .optional()
    .describe(
      'Comma-separated content types to keep, e.g. `course,download`; all types when absent.',
    ),
  ids: z
    .string()
    .max(5000)
    .transform((value) => [
      ...new Set(
        value
          .split(',')
          .map((part) => part.trim())
          .filter((part) => part.length > 0),
      ),
    ])
    .pipe(z.array(idSchema).min(1).max(100))
    .optional()
    .describe(
      'Comma-separated ids to keep, at most 100, to name a known set of items in one read.',
    ),
});
export type ContentQuery = z.infer<typeof ContentQuery>;
type _ContentQueryMatches = Matches<DomainListContentQuery, ContentQuery>;

export const ContentListItem = contentListItemSchema;
export const ContentPage = paginated(ContentListItem);
export type ContentPage = z.infer<typeof ContentPage>;

export const CourseIdParam = z.object({ courseId: z.string().describe('The course id.') });
export type CourseIdParam = z.infer<typeof CourseIdParam>;
