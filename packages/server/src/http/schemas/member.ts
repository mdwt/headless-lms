// Member resource schemas: the signed-in person's own records.
import { z } from 'zod';
import { progressReportItemSchema } from '@headless-lms/core/schemas';
import { permissionSchema } from '@headless-lms/core/schemas';

export const MemberCourseIdParam = z.object({ courseId: z.string() });
export type MemberCourseIdParam = z.infer<typeof MemberCourseIdParam>;

export const LearnActivityAssetParams = z.object({ activityId: z.string(), assetId: z.string() });
export type LearnActivityAssetParams = z.infer<typeof LearnActivityAssetParams>;

/** The portal org's public identity — the student surface themes against it. */
export const MemberOrg = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
});
export type MemberOrg = z.infer<typeof MemberOrg>;

/** Who the caller is within the session's org. The session cookie identifies
 *  an auth user; the learner surface is keyed on `org_users.id`. */
export const MemberViewer = z.object({
  orgUserId: z.string(),
  orgRole: z.object({ key: z.string(), name: z.string() }),
  permissions: z.array(permissionSchema),
  orgPermissions: z.array(permissionSchema),
});
export type MemberViewer = z.infer<typeof MemberViewer>;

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
    reports: z.array(ProgressReportItem),
  })
  .strict();
export type ReportProgress = z.infer<typeof ReportProgress>;

/** The reported target's state after the service decided. */
export const ProgressStatus = z.object({
  status: z.enum(['in-progress', 'completed']),
});
export type ProgressStatus = z.infer<typeof ProgressStatus>;

/** Per-course progress, derived on read against current structure. */
export const CourseProgress = z.object({
  /** Keyed by activity id; absent key = not started. */
  activities: z.record(z.string(), z.enum(['in-progress', 'completed'])),
  /** Integer 0–100, completed ÷ current activities, rounded. */
  percent: z.int().min(0).max(100),
  completed: z.boolean(),
  /** Keyed by activity id: the per-asset reported state map (opaque). */
  positions: z.record(z.string(), z.unknown()),
});
export type CourseProgress = z.infer<typeof CourseProgress>;
