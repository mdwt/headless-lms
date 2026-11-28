// Courses-page derivation. Pure functions over the server-fetched course list,
// plus the URL vocabulary the toolbar writes into.
import type { CourseSummaryVM } from "./types";
import type { CourseSummary } from "./api/types";
import { adaptCourseSummary } from "./adapt";
import { percentOf } from "./progress";

export type CourseState = "in-progress" | "not-started" | "completed" | "expired";
export type FilterValue = "all" | "inprogress" | "completed";
export type SortValue = "recent" | "progress" | "title";
export type LayoutValue = "grid" | "list";

export const FILTERS = ["all", "inprogress", "completed"] as const;
export const SORTS = ["recent", "progress", "title"] as const;
export const LAYOUTS = ["grid", "list"] as const;

export interface DashboardParams {
  filter: FilterValue;
  sort: SortValue;
  layout: LayoutValue;
}

export const DEFAULT_PARAMS: DashboardParams = {
  filter: "all",
  sort: "recent",
  layout: "grid",
};

/** One course as the cards, rows and hero want it. */
export interface CourseView {
  course: CourseSummaryVM;
  percent: number;
  done: number;
  state: CourseState;
}

export type SearchParams = Record<string, string | string[] | undefined>;

function pick<T extends string>(
  allowed: readonly T[],
  raw: string | string[] | undefined,
  fallback: T,
): T {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return allowed.includes(value as T) ? (value as T) : fallback;
}

export function parseDashboardParams(sp: SearchParams): DashboardParams {
  return {
    filter: pick(FILTERS, sp.filter, DEFAULT_PARAMS.filter),
    sort: pick(SORTS, sp.sort, DEFAULT_PARAMS.sort),
    layout: pick(LAYOUTS, sp.layout, DEFAULT_PARAMS.layout),
  };
}

/** Link target for a view, omitting defaults so the plain URL stays clean. */
export function dashboardHref(params: DashboardParams): string {
  const query = new URLSearchParams();
  for (const key of ["filter", "sort", "layout"] as const) {
    if (params[key] !== DEFAULT_PARAMS[key]) query.set(key, params[key]);
  }
  const qs = query.toString();
  return qs ? `/?${qs}` : "/";
}

export interface LessonCounts {
  completed: number;
  inProgress: number;
}

export function toCourseView(course: CourseSummaryVM, lessons: LessonCounts): CourseView {
  const percent = percentOf(lessons.completed, lessons.inProgress, course.lessonCount);
  return {
    course,
    percent,
    done: lessons.completed,
    state: stateOf(percent, lessons.completed, lessons.inProgress),
  };
}

function stateOf(percent: number, done: number, started: number): CourseState {
  if (percent >= 100) return "completed";
  if (done === 0 && started === 0) return "not-started";
  return "in-progress";
}

export const COURSES_PAGE_SIZE = 24;

export interface CoursesListQuery {
  sort: "-lastActivityAt" | "-progress" | "title";
  progress?: "in_progress" | "completed";
}

const SORT_KEYS = {
  recent: "-lastActivityAt",
  progress: "-progress",
  title: "title",
} as const satisfies Record<SortValue, CoursesListQuery["sort"]>;

const PROGRESS_FILTERS = {
  all: undefined,
  inprogress: "in_progress",
  completed: "completed",
} as const satisfies Record<FilterValue, CoursesListQuery["progress"]>;

export function coursesQuery(params: DashboardParams): CoursesListQuery {
  const progress = PROGRESS_FILTERS[params.filter];
  return { sort: SORT_KEYS[params.sort], ...(progress && { progress }) };
}

export function courseViewOf(course: CourseSummary): CourseView {
  return toCourseView(adaptCourseSummary(course), {
    completed: course.completedActivities,
    inProgress: course.inProgressActivities,
  });
}

export function courseHref(courseId: string): string {
  return `/courses/${courseId}`;
}
