// Member resource schemas — the student-facing read surface. Reuses the Course
// and Module payloads (identical wire shape to the back-office API, including
// the opaque activity `settings` blob) so one renderer path serves both.
import { z } from 'zod';
import {
  memberCourseProgressSchema,
  memberCourseSortSchema,
  memberDownloadSortSchema,
  progressReportItemSchema,
} from '@headless-lms/core/schemas';
import { Course } from './content.js';
import { Download, DownloadFile } from './downloads.js';
import { permissionSchema } from '@headless-lms/core/schemas';
import { ListQuery, paginated } from './shared.js';

/** Courses the authenticated student is actively enrolled in (published only). */
export const MemberCourse = Course.extend({
  totalActivities: z.int().min(0).describe("The course's published activities"),
  completedActivities: z.int().min(0).describe('The published activities you completed'),
  inProgressActivities: z
    .int()
    .min(0)
    .describe('The published activities you started and have not completed'),
});
export type MemberCourse = z.infer<typeof MemberCourse>;

export const MemberCoursesQuery = ListQuery.extend({
  sort: memberCourseSortSchema
    .optional()
    .describe(
      'Sort field, `-` for descending. Defaults to `-lastActivityAt`. `progress` is the share of the published lessons done, a started lesson counting half. Courses never opened sort last by `lastActivityAt` both ways.',
    ),
  progress: memberCourseProgressSchema
    .optional()
    .describe(
      '`not_started`: no lesson opened. `completed`: every published lesson completed. `in_progress`: the rest.',
    ),
});
export type MemberCoursesQuery = z.infer<typeof MemberCoursesQuery>;

export const MemberCoursesPage = paginated(MemberCourse);
export type MemberCoursesPage = z.infer<typeof MemberCoursesPage>;

const courseCount = z.int().min(0);

export const MemberSummary = z.object({
  courses: z
    .object({
      notStarted: courseCount.describe('Courses with no lesson opened'),
      inProgress: courseCount.describe('Courses opened and not completed'),
      completed: courseCount.describe('Courses with every published lesson completed'),
    })
    .describe(
      'The published courses you hold, directly or through a bundle, by your progress on each',
    ),
  lessons: z
    .object({
      completed: courseCount.describe(
        'The published lessons you completed in those courses, the sum of `completedActivities` over your course list',
      ),
    })
    .describe('The published lessons of those same courses, counted by your progress'),
});
export type MemberSummary = z.infer<typeof MemberSummary>;

export const MemberCourseIdParam = z.object({ courseId: z.string() });
export type MemberCourseIdParam = z.infer<typeof MemberCourseIdParam>;

export const LearnActivityAssetParams = z.object({ activityId: z.string(), assetId: z.string() });
export type LearnActivityAssetParams = z.infer<typeof LearnActivityAssetParams>;

/** Downloads the authenticated student is actively entitled to (published only). */
export const MemberDownloadRow = Download.extend({
  fileCount: z.int().min(0).describe('The files you can download from it'),
});
export type MemberDownloadRow = z.infer<typeof MemberDownloadRow>;

export const MemberDownloadsQuery = ListQuery.extend({
  sort: memberDownloadSortSchema
    .optional()
    .describe('Sort field, `-` for descending. Defaults to `title`.'),
});
export type MemberDownloadsQuery = z.infer<typeof MemberDownloadsQuery>;

export const MemberDownloadsPage = paginated(MemberDownloadRow);
export type MemberDownloadsPage = z.infer<typeof MemberDownloadsPage>;

/** One entitled download plus its ordered assets. */
export const MemberDownload = z.object({
  download: Download,
  assets: z.array(DownloadFile),
});
export type MemberDownload = z.infer<typeof MemberDownload>;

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
