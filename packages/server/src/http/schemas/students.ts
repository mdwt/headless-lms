// Students resource schemas.
import { z } from 'zod';
import { ListQuery, paginated, OrgUserProfileSchema } from './shared.js';
import { ItemRole } from './members.js';

export const OrgUserStatus = z.enum(['invited', 'active']);
export type OrgUserStatus = z.infer<typeof OrgUserStatus>;

export const Student = OrgUserProfileSchema.extend({
  email: z
    .string()
    .nullable()
    .describe("An invited person's email is the one on the organization's own invite."),
  entitlementCount: z.number().int(),
  /** 0–100, averaged across active entitlements. */
  avgProgress: z.number().int(),
  /** `invited` means an admin added them and they have not accepted yet. */
  status: OrgUserStatus,
  joinedAt: z.string(),
  lastActiveAt: z.string().nullable(),
  items: z.array(ItemRole).describe('The roles they hold on content items.'),
});
export type Student = z.infer<typeof Student>;

export const StudentCourseProgress = z.object({
  courseId: z.string(),
  title: z.string(),
  totalActivities: z.number().int(),
  completedActivities: z.number().int(),
  /** 0–100, completed published activities over the course's total. */
  progress: z.number().int(),
  startedAt: z.string().nullable(),
  lastActivityAt: z.string().nullable(),
  completedAt: z.string().nullable(),
});
export type StudentCourseProgress = z.infer<typeof StudentCourseProgress>;

export const StudentAnalytics = z.object({
  enrolled: z.number().int(),
  started: z.number().int(),
  completed: z.number().int(),
  avgProgress: z.number().int(),
  courses: z.array(StudentCourseProgress),
});
export type StudentAnalytics = z.infer<typeof StudentAnalytics>;

export const StudentsQuery = ListQuery.extend({
  withoutAccessTo: z
    .string()
    .optional()
    .describe('Only students without active access to this content, for a grant picker.'),
});
export type StudentsQuery = z.infer<typeof StudentsQuery>;

export const StudentsPage = paginated(Student);
export type StudentsPage = z.infer<typeof StudentsPage>;

export const StudentIdParam = z.object({ id: z.string() });
export type StudentIdParam = z.infer<typeof StudentIdParam>;
