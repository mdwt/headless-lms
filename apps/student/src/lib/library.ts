import { adaptCourseSummary } from "./adapt";
import type { CourseSummary } from "./api/types";
import {
  DEFAULT_PARAMS,
  courseQueryOf,
  toCourseView,
  type CourseView,
  type DashboardParams,
} from "./dashboard";

type CoursePage = { rows: CourseSummary[]; total: number };
type ListCourses = (query: ReturnType<typeof courseQueryOf>) => Promise<CoursePage>;

export interface Library {
  views: CourseView[];
  total: number;
  hero: CourseView | undefined;
  enrolled: number;
  inProgress: number;
  completed: number;
}

const viewOf = (row: CourseSummary) => toCourseView(adaptCourseSummary(row), row.progress);

const activeAt = (row: CourseSummary) => row.progress?.lastActivityAt ?? "";

function latest(rows: CourseSummary[]): CourseSummary | undefined {
  return rows.reduce<CourseSummary | undefined>(
    (best, row) => (best === undefined || activeAt(row) > activeAt(best) ? row : best),
    undefined,
  );
}

export async function readLibrary(
  params: DashboardParams,
  listCourses: ListCourses,
): Promise<Library> {
  const showsAll = params.filter === "all" && params.q === "" && params.page === 1;
  const pageRead = listCourses(courseQueryOf(params));
  const allRead = showsAll ? pageRead : listCourses(courseQueryOf(DEFAULT_PARAMS));
  const [page, all] = await Promise.all([pageRead, allRead]);
  const shown = { views: page.rows.map(viewOf), total: page.total, enrolled: all.total };

  if (all.total <= all.rows.length) {
    const started = all.rows.filter((row) => viewOf(row).state === "in-progress");
    const hero = latest(started);
    return {
      ...shown,
      hero: hero && viewOf(hero),
      inProgress: started.length,
      completed: all.rows.filter((row) => viewOf(row).state === "completed").length,
    };
  }

  const [started, completed] = await Promise.all([
    listCourses({ ...courseQueryOf({ ...DEFAULT_PARAMS, filter: "inprogress" }), pageSize: 1 }),
    listCourses({ ...courseQueryOf({ ...DEFAULT_PARAMS, filter: "completed" }), pageSize: 1 }),
  ]);
  const hero = started.rows[0];
  return {
    ...shown,
    hero: hero && viewOf(hero),
    inProgress: started.total,
    completed: completed.total,
  };
}
