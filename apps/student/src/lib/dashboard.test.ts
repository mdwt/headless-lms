import { describe, expect, it } from "vitest";

import {
  DEFAULT_PARAMS,
  courseViewOf,
  coursesQuery,
  dashboardHref,
  parseDashboardParams,
  toCourseView,
} from "./dashboard";
import type { CourseSummaryVM } from "./types";

function course(id: string, title: string, lessonCount: number): CourseSummaryVM {
  return { id, title, description: "", category: "General", tone: "indigo", lessonCount };
}

describe("parseDashboardParams", () => {
  it("defaults every knob when absent", () => {
    expect(parseDashboardParams({})).toEqual({ filter: "all", sort: "recent", layout: "grid" });
  });

  it("reads valid values", () => {
    expect(parseDashboardParams({ filter: "completed", sort: "title", layout: "list" })).toEqual({
      filter: "completed",
      sort: "title",
      layout: "list",
    });
  });

  it("falls back on unknown values rather than trusting the URL", () => {
    expect(parseDashboardParams({ filter: "bogus", sort: "", layout: "table" })).toEqual({
      filter: "all",
      sort: "recent",
      layout: "grid",
    });
  });

  it("takes the first entry of a repeated param", () => {
    expect(parseDashboardParams({ filter: ["completed", "all"] }).filter).toBe("completed");
  });
});

describe("dashboardHref", () => {
  it("is bare when everything is default", () => {
    expect(dashboardHref({ filter: "all", sort: "recent", layout: "grid" })).toBe("/");
  });

  it("only carries non-default knobs", () => {
    expect(dashboardHref({ filter: "completed", sort: "recent", layout: "list" })).toBe(
      "/?filter=completed&layout=list",
    );
  });
});

describe("toCourseView", () => {
  it("counts in-progress lessons as half", () => {
    const v = toCourseView(course("c1", "Course", 10), { completed: 2, inProgress: 1 });
    expect(v.percent).toBe(25);
    expect(v.done).toBe(2);
    expect(v.state).toBe("in-progress");
  });

  it("is not-started with no reported lessons", () => {
    const v = toCourseView(course("c1", "Course", 4), { completed: 0, inProgress: 0 });
    expect(v).toMatchObject({ percent: 0, done: 0, state: "not-started" });
  });

  it("is completed once every lesson is done", () => {
    const v = toCourseView(course("c1", "Course", 2), { completed: 2, inProgress: 0 });
    expect(v).toMatchObject({ percent: 100, state: "completed" });
  });

  it("stays at 0 percent for a course with no lessons", () => {
    expect(toCourseView(course("c1", "Course", 0), { completed: 0, inProgress: 0 }).percent).toBe(
      0,
    );
  });
});

describe("coursesQuery", () => {
  it("asks for recently opened courses first by default", () => {
    expect(coursesQuery(DEFAULT_PARAMS)).toEqual({ sort: "-lastActivityAt" });
  });

  it("maps each sort to the list's sort key", () => {
    expect(coursesQuery({ ...DEFAULT_PARAMS, sort: "progress" }).sort).toBe("-progress");
    expect(coursesQuery({ ...DEFAULT_PARAMS, sort: "title" }).sort).toBe("title");
  });

  it("maps each filter to the list's progress filter", () => {
    expect(coursesQuery({ ...DEFAULT_PARAMS, filter: "inprogress" }).progress).toBe("in_progress");
    expect(coursesQuery({ ...DEFAULT_PARAMS, filter: "completed" }).progress).toBe("completed");
    expect(coursesQuery({ ...DEFAULT_PARAMS, filter: "all" })).not.toHaveProperty("progress");
  });
});

describe("courseViewOf", () => {
  it("derives the card from the row's lesson counts", () => {
    const v = courseViewOf({
      id: "c1",
      title: "Course",
      description: "",
      category: "General",
      totalActivities: 4,
      completedActivities: 1,
      inProgressActivities: 2,
    } as Parameters<typeof courseViewOf>[0]);
    expect(v).toMatchObject({ percent: 50, done: 1, state: "in-progress" });
    expect(v.course).toMatchObject({ id: "c1", lessonCount: 4 });
  });
});
