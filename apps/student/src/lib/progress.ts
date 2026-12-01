// Derived progress — never stored, always computed (handoff "Derived progress").
import type { CourseProgress } from "./api/types";
import type { Completion, Course, Lesson, LessonStatus } from "./types";

export function lessonStatus(completion: Completion, lessonId: string): LessonStatus {
  return completion[lessonId] ?? "not-started";
}

/** Flattened lesson list across modules, in module/lesson order. */
/** The API's per-activity statuses as a lookup by activity id. */
export function completionOf(progress: CourseProgress | null): Completion {
  return Object.fromEntries(
    (progress?.activities ?? []).map((activity) => [activity.activityId, activity.status]),
  );
}

/** The position the player last reported per activity, for the ones that have one. */
export function positionsOf(progress: CourseProgress | null): Record<string, unknown> {
  return Object.fromEntries(
    (progress?.activities ?? []).flatMap((activity) =>
      activity.position === null ? [] : [[activity.activityId, activity.position]],
    ),
  );
}

export function flattenLessons(course: Course): Lesson[] {
  return course.modules.flatMap((m) => m.lessons);
}

export function totalLessons(course: Course): number {
  return flattenLessons(course).length;
}

export function completedCount(course: Course, completion: Completion): number {
  return flattenLessons(course).filter((l) => lessonStatus(completion, l.id) === "completed")
    .length;
}

export function inProgressCount(course: Course, completion: Completion): number {
  return flattenLessons(course).filter((l) => lessonStatus(completion, l.id) === "in-progress")
    .length;
}

/** round(100 * (completed + 0.5*inProgress) / total) — in-progress counts as half. */
export function percentOf(done: number, inProgress: number, total: number): number {
  if (total === 0) return 0;
  return Math.round((100 * (done + 0.5 * inProgress)) / total);
}

export function coursePercent(course: Course, completion: Completion): number {
  return percentOf(
    completedCount(course, completion),
    inProgressCount(course, completion),
    totalLessons(course),
  );
}

export function moduleCounts(
  course: Course,
  moduleId: string,
  completion: Completion,
): { done: number; total: number } {
  const mod = course.modules.find((m) => m.id === moduleId);
  if (!mod) return { done: 0, total: 0 };
  const done = mod.lessons.filter((l) => lessonStatus(completion, l.id) === "completed").length;
  return { done, total: mod.lessons.length };
}

export function isCourseCompleted(course: Course, completion: Completion): boolean {
  return coursePercent(course, completion) >= 100;
}

/**
 * Sequential locking: a lesson is locked if its index is past the first
 * not-completed lesson. The current lesson is never locked.
 */
export function isLessonLocked(
  course: Course,
  lessonId: string,
  completion: Completion,
  currentLessonId: string,
  enabled: boolean,
): boolean {
  if (!enabled) return false;
  if (lessonId === currentLessonId) return false;
  const flat = flattenLessons(course);
  const firstIncomplete = flat.findIndex((l) => lessonStatus(completion, l.id) !== "completed");
  if (firstIncomplete === -1) return false;
  const idx = flat.findIndex((l) => l.id === lessonId);
  return idx > firstIncomplete;
}

export function findLesson(course: Course, lessonId: string): Lesson | undefined {
  return flattenLessons(course).find((l) => l.id === lessonId);
}

export function moduleOfLesson(course: Course, lessonId: string) {
  return course.modules.find((m) => m.lessons.some((l) => l.id === lessonId));
}

export function adjacentLesson(course: Course, lessonId: string, dir: 1 | -1): Lesson | undefined {
  const flat = flattenLessons(course);
  const idx = flat.findIndex((l) => l.id === lessonId);
  if (idx === -1) return undefined;
  return flat[idx + dir];
}
