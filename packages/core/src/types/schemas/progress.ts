import { z } from 'zod';
import { idSchema, jsonValueSchema } from './shared.js';

export const progressTargetTypeSchema = z.enum(['activity', 'module', 'course']);
export type ProgressTargetType = z.infer<typeof progressTargetTypeSchema>;

export const progressRecordSchema = z
  .object({
    id: idSchema,
    orgId: idSchema,
    orgUserId: idSchema,
    targetType: progressTargetTypeSchema,
    targetId: idSchema,
    startedAt: z.coerce.date(),
    position: jsonValueSchema.nullable(),
    completedAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
  })
  .strict();
export type ProgressRecord = z.output<typeof progressRecordSchema>;
export type ProgressRecordInput = z.input<typeof progressRecordSchema>;

export const progressMediaSchema = z.record(
  z.string(),
  z
    .object({
      highestWatched: z.number().min(0).optional(),
      emittedWatched: z.number().min(0),
      flushDueAt: z.string().nullable(),
      finished: z.boolean(),
    })
    .strict(),
);
export type ProgressMedia = z.infer<typeof progressMediaSchema>;

export const progressVideoEventSchema = z
  .object({
    orgId: idSchema,
    orgUserId: idSchema,
    activityId: idSchema,
    courseId: idSchema,
    assetId: idSchema,
    seconds: z.number().min(0),
    furthest: z.number().min(0),
    watchedSeconds: z.number().min(0),
    addedSeconds: z.number().min(0),
    duration: z.number().min(0).nullable(),
  })
  .strict();
export type ProgressVideoEvent = z.infer<typeof progressVideoEventSchema>;

export const progressTargetSchema = z
  .object({
    orgUserId: idSchema,
    targetType: progressTargetTypeSchema,
    targetId: idSchema,
  })
  .strict();
export type ProgressTarget = z.infer<typeof progressTargetSchema>;

const MAX_REPORTED_ASSET_LENGTH = 128;

export const progressReportItemSchema = z
  .object({
    asset: z.string().max(MAX_REPORTED_ASSET_LENGTH).optional(),
    completed: z.boolean().optional(),
  })
  .catchall(jsonValueSchema);
export type ProgressReportItem = z.infer<typeof progressReportItemSchema>;

export const progressReportsSchema = z.array(progressReportItemSchema).max(100);

export const reportProgressInputSchema = z
  .object({
    activityId: idSchema,
    reports: progressReportsSchema,
  })
  .strict();
export type ReportProgressInput = z.infer<typeof reportProgressInputSchema>;

const courseProgressFields = {
  totalActivities: z
    .number()
    .int()
    .min(0)
    .describe('Published activities in the course. Unpublished activities never count.'),
  completedActivities: z
    .number()
    .int()
    .min(0)
    .describe('Published activities of the course the person completed.'),
  progress: z
    .number()
    .int()
    .min(0)
    .max(100)
    .describe(
      '0 to 100: completed published activities over the total, rounded. 0 for a course with no published activity.',
    ),
  startedAt: z.coerce
    .date()
    .nullable()
    .describe(
      'When the person first opened a published activity of the course. Null when they opened none.',
    ),
  lastActivityAt: z.coerce
    .date()
    .nullable()
    .describe(
      "When the person's progress on a published activity of the course last changed. Null when they opened none.",
    ),
  completedAt: z.coerce
    .date()
    .nullable()
    .describe(
      'When the person completed the course: the moment every activity published then was complete. Null until then. It stays when activities are published later.',
    ),
};

export const activityProgressStatusSchema = z
  .enum(['not-started', 'in-progress', 'completed'])
  .describe(
    '`not-started`: the person never opened the activity. `in-progress`: opened and not complete. `completed`: complete.',
  );
export type ActivityProgressStatus = z.infer<typeof activityProgressStatusSchema>;

export const activityProgressSchema = z
  .object({
    activityId: idSchema,
    moduleId: idSchema.describe('The module the activity is in.'),
    status: activityProgressStatusSchema,
    startedAt: z.coerce
      .date()
      .nullable()
      .describe('When the person first opened the activity. Null for `not-started`.'),
    completedAt: z.coerce
      .date()
      .nullable()
      .describe('When the activity was completed. Null unless `completed`.'),
    position: jsonValueSchema
      .nullable()
      .describe(
        'What the player last reported for the activity, to resume from: an object keyed by asset id, or `self` for the activity itself, whose values are free-form JSON in the vocabulary of that asset type. Null when nothing was reported.',
      ),
  })
  .strict();
export type ActivityProgress = z.output<typeof activityProgressSchema>;

export const courseProgressSchema = z
  .object({
    courseId: idSchema,
    ...courseProgressFields,
    activities: z
      .array(activityProgressSchema)
      .describe(
        'One entry per published activity of the course, in course order: by module, then by position in the module.',
      ),
  })
  .strict();
export type CourseProgress = z.output<typeof courseProgressSchema>;

export const personCourseProgressSchema = z
  .object({
    courseId: idSchema,
    title: z.string().describe('The title of the course.'),
    ...courseProgressFields,
  })
  .strict();
export type PersonCourseProgress = z.output<typeof personCourseProgressSchema>;

export const personProgressSchema = z
  .object({
    orgUserId: idSchema.describe('The person the progress is of.'),
    enrolled: z
      .number()
      .int()
      .min(0)
      .describe('Courses an active grant opens to the person. The number of rows in `courses`.'),
    started: z
      .number()
      .int()
      .min(0)
      .describe('Of those courses, the ones where the person opened a published activity.'),
    completed: z.number().int().min(0).describe('Of those courses, the ones the person completed.'),
    avgProgress: z
      .number()
      .int()
      .min(0)
      .max(100)
      .describe(
        'The mean of `progress` over those courses, rounded. 0 when there is none. The same figure as `avgProgress` on the person.',
      ),
    courses: z
      .array(personCourseProgressSchema)
      .describe('One row per course, by title, then by course id.'),
  })
  .strict();
export type PersonProgress = z.output<typeof personProgressSchema>;

export const memberProgressSummarySchema = z
  .object({
    total: z
      .number()
      .int()
      .min(0)
      .describe(
        'Published courses an active grant opens to the caller, through a grant to the course or to a bundle that holds it. Each course counts once.',
      ),
    notStarted: z
      .number()
      .int()
      .min(0)
      .describe('Of those courses, the ones where the caller opened no published activity.'),
    inProgress: z
      .number()
      .int()
      .min(0)
      .describe(
        'Of those courses, the ones where the caller opened a published activity and their progress is below 100 percent.',
      ),
    completed: z
      .number()
      .int()
      .min(0)
      .describe("Of those courses, the ones where the caller's progress is 100 percent."),
  })
  .strict();
export type MemberProgressSummary = z.output<typeof memberProgressSummarySchema>;

export const courseActivityEngagementSchema = z
  .object({
    activityId: idSchema,
    title: z.string().describe('The title of the activity; empty when it has none.'),
    moduleId: idSchema.describe('The module the activity is in.'),
    moduleTitle: z.string().describe('The title of that module.'),
    started: z
      .number()
      .int()
      .min(0)
      .describe('Enrolled people who opened the activity, the ones who completed it included.'),
    completed: z.number().int().min(0).describe('Enrolled people who completed the activity.'),
  })
  .strict();
export type CourseActivityEngagement = z.output<typeof courseActivityEngagementSchema>;

export const courseAnalyticsSchema = z
  .object({
    courseId: idSchema,
    enrolled: z
      .number()
      .int()
      .min(0)
      .describe(
        'People an active grant opens the course to now, through a grant to the course or to a bundle that holds it. Each person counts once.',
      ),
    started: z
      .number()
      .int()
      .min(0)
      .describe('Enrolled people who opened a published activity of the course.'),
    completed: z.number().int().min(0).describe('Enrolled people who completed the course.'),
    avgProgress: z
      .number()
      .int()
      .min(0)
      .max(100)
      .describe(
        "The mean of the enrolled people's progress in the course, each 0 to 100, rounded. 0 when nobody is enrolled.",
      ),
    activities: z
      .array(courseActivityEngagementSchema)
      .describe(
        'One entry per published activity of the course, in course order: by module, then by position in the module.',
      ),
  })
  .strict();
export type CourseAnalytics = z.output<typeof courseAnalyticsSchema>;
