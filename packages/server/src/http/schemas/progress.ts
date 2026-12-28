import {
  activityProgressSchema,
  courseActivityEngagementSchema,
  courseAnalyticsSchema,
  courseProgressSchema,
  memberProgressSummarySchema,
  personCourseProgressSchema,
  personProgressSchema,
} from '@headless-lms/core/schemas';
import type { z } from 'zod';

export const ActivityProgress = activityProgressSchema;
export type ActivityProgress = z.infer<typeof ActivityProgress>;

export const CourseProgress = courseProgressSchema;
export type CourseProgress = z.infer<typeof CourseProgress>;

export const MemberProgressSummary = memberProgressSummarySchema;
export type MemberProgressSummary = z.infer<typeof MemberProgressSummary>;

export const PersonCourseProgress = personCourseProgressSchema;
export type PersonCourseProgress = z.infer<typeof PersonCourseProgress>;

export const PersonProgress = personProgressSchema;
export type PersonProgress = z.infer<typeof PersonProgress>;

export const CourseActivityEngagement = courseActivityEngagementSchema;
export type CourseActivityEngagement = z.infer<typeof CourseActivityEngagement>;

export const CourseAnalytics = courseAnalyticsSchema;
export type CourseAnalytics = z.infer<typeof CourseAnalytics>;
