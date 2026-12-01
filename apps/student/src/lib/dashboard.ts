import type { CourseProgressState, CourseProgressSummary, CourseSort } from "./api/types";
import type { CourseSummaryVM } from "./types";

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
  q: string;
  page: number;
}

export const DEFAULT_PARAMS: DashboardParams = {
  filter: "all",
  sort: "recent",
  layout: "grid",
  q: "",
  page: 1,
};

const MAX_SEARCH = 200;

export const DASHBOARD_PAGE_SIZE = 24;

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

function searchOf(raw: string | string[] | undefined): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return (value ?? "").trim().slice(0, MAX_SEARCH);
}

function pageOf(raw: string | string[] | undefined): number {
  const value = Number(Array.isArray(raw) ? raw[0] : raw);
  return Number.isInteger(value) && value > 1 ? value : DEFAULT_PARAMS.page;
}

export function parseDashboardParams(sp: SearchParams): DashboardParams {
  return {
    filter: pick(FILTERS, sp.filter, DEFAULT_PARAMS.filter),
    sort: pick(SORTS, sp.sort, DEFAULT_PARAMS.sort),
    layout: pick(LAYOUTS, sp.layout, DEFAULT_PARAMS.layout),
    q: searchOf(sp.q),
    page: pageOf(sp.page),
  };
}

/** Link target for a view, omitting defaults so the plain URL stays clean. */
export function dashboardHref(params: DashboardParams): string {
  const query = new URLSearchParams();
  for (const key of ["filter", "sort", "layout"] as const) {
    if (params[key] !== DEFAULT_PARAMS[key]) query.set(key, params[key]);
  }
  const search = params.q.trim();
  if (search) query.set("q", search);
  if (params.page !== DEFAULT_PARAMS.page) query.set("page", String(params.page));
  const qs = query.toString();
  return qs ? `/?${qs}` : "/";
}

const PROGRESS_OF: Record<FilterValue, CourseProgressState | undefined> = {
  all: undefined,
  inprogress: "in_progress",
  completed: "completed",
};

const SORT_OF: Record<SortValue, CourseSort> = {
  recent: "-lastActivityAt",
  progress: "-progress",
  title: "title",
};

/** The course list read a dashboard view asks the API for. */
export function courseQueryOf(params: DashboardParams): {
  progress?: CourseProgressState;
  search?: string;
  sort: CourseSort;
  page: number;
  pageSize: number;
} {
  return {
    progress: PROGRESS_OF[params.filter],
    search: params.q || undefined,
    sort: SORT_OF[params.sort],
    page: params.page,
    pageSize: DASHBOARD_PAGE_SIZE,
  };
}

export function toCourseView(
  course: CourseSummaryVM,
  progress: Pick<CourseProgressSummary, "percent" | "completedLessons" | "startedLessons"> | null,
): CourseView {
  const percent = progress?.percent ?? 0;
  const done = progress?.completedLessons ?? 0;
  const started = progress?.startedLessons ?? 0;
  return { course, percent, done, state: stateOf(percent, done, started) };
}

function stateOf(percent: number, done: number, started: number): CourseState {
  if (percent >= 100) return "completed";
  if (done === 0 && started === 0) return "not-started";
  return "in-progress";
}

export function courseHref(courseId: string): string {
  return `/courses/${courseId}`;
}
