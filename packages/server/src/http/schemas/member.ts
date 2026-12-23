// Member resource schemas: the signed-in person's own records.
import { z } from 'zod';
import { progressReportItemSchema, progressReportsSchema } from '@headless-lms/core/schemas';

export const MemberCourseIdParam = z.object({ courseId: z.string().describe('The course id.') });
export type MemberCourseIdParam = z.infer<typeof MemberCourseIdParam>;

export const LearnActivityAssetParams = z.object({
  activityId: z.string().describe('The activity id.'),
  assetId: z.string().describe('The asset id.'),
});
export type LearnActivityAssetParams = z.infer<typeof LearnActivityAssetParams>;

/** One reported fact — never a decision. `asset` names the subject within the
 *  activity (absent = the activity itself); `completed` is the learner's
 *  activity-level claim. Every other field is the asset type's own vocabulary,
 *  passed through opaquely. */
export const ProgressReportItem = progressReportItemSchema;
export type ProgressReportItem = z.infer<typeof ProgressReportItem>;

/** The report envelope: the target (key names the content type) and a batch of
 *  items. `[]` is a bare touch — it creates the record. */
export const ReportProgress = z
  .object({
    activity: z.string(),
    reports: progressReportsSchema,
  })
  .strict();
export type ReportProgress = z.infer<typeof ReportProgress>;

/** The reported target's state after the service decided. */
export const ProgressStatus = z.object({
  status: z.enum(['in-progress', 'completed']),
});
export type ProgressStatus = z.infer<typeof ProgressStatus>;
