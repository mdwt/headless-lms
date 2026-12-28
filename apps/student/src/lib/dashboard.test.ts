import { describe, expect, it } from "vitest";

import {
  DASHBOARD_PAGE_SIZE,
  courseQueryOf,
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
    expect(parseDashboardParams({})).toEqual({
      filter: "all",
      sort: "recent",
      layout: "grid",
      q: "",
      page: 1,
    });
  });

  it("reads valid values", () => {
    expect(
      parseDashboardParams({
        filter: "completed",
        sort: "title",
        layout: "list",
        q: "  glazing  ",
        page: "2",
      }),
    ).toEqual({
      filter: "completed",
      sort: "title",
      layout: "list",
      q: "glazing",
      page: 2,
    });
  });

  it("falls back on unknown values rather than trusting the URL", () => {
    expect(
      parseDashboardParams({ filter: "bogus", sort: "", layout: "table", page: "-1" }),
    ).toEqual({
      filter: "all",
      sort: "recent",
      layout: "grid",
      q: "",
      page: 1,
    });
  });

  it("takes the first entry of a repeated param", () => {
    expect(parseDashboardParams({ filter: ["completed", "all"] }).filter).toBe("completed");
  });

  it.each(["9007199254740992", "99999999999999999999", "1e300"])(
    "keeps an oversized page %s within the API limit for the last-page redirect",
    (page) => {
      expect(courseQueryOf(parseDashboardParams({ page })).page).toBe(Number.MAX_SAFE_INTEGER);
    },
  );
});

describe("dashboardHref", () => {
  it("is bare when everything is default", () => {
    expect(dashboardHref({ filter: "all", sort: "recent", layout: "grid", q: "", page: 1 })).toBe(
      "/",
    );
  });

  it("carries a search", () => {
    expect(
      dashboardHref({ filter: "all", sort: "recent", layout: "grid", q: " clay ", page: 1 }),
    ).toBe("/?q=clay");
  });

  it("only carries non-default knobs", () => {
    expect(
      dashboardHref({ filter: "completed", sort: "recent", layout: "list", q: "", page: 2 }),
    ).toBe("/?filter=completed&layout=list&page=2");
  });
});

describe("toCourseView", () => {
  it("shows the percent and the completed lessons the course carries", () => {
    const v = toCourseView(course("c1", "Course", 10), {
      percent: 20,
      completedLessons: 2,
      startedLessons: 1,
    });
    expect(v.percent).toBe(20);
    expect(v.done).toBe(2);
    expect(v.state).toBe("in-progress");
  });

  it("is in progress once a lesson is opened, before any is completed", () => {
    const v = toCourseView(course("c1", "Course", 4), {
      percent: 0,
      completedLessons: 0,
      startedLessons: 1,
    });
    expect(v).toMatchObject({ percent: 0, done: 0, state: "in-progress" });
  });

  it("is not-started with no reported lessons, and without progress", () => {
    const none = { percent: 0, completedLessons: 0, startedLessons: 0 };
    expect(toCourseView(course("c1", "Course", 4), none)).toMatchObject({
      percent: 0,
      done: 0,
      state: "not-started",
    });
    expect(toCourseView(course("c1", "Course", 4), null).state).toBe("not-started");
  });

  it("is completed once every lesson is done", () => {
    const v = toCourseView(course("c1", "Course", 2), {
      percent: 100,
      completedLessons: 2,
      startedLessons: 0,
    });
    expect(v).toMatchObject({ percent: 100, state: "completed" });
  });
});

describe("courseQueryOf", () => {
  it("asks the API for the search", () => {
    expect(
      courseQueryOf({ filter: "all", sort: "title", layout: "grid", q: "clay", page: 1 }),
    ).toMatchObject({ search: "clay" });
  });

  it("asks the API for the filter, the sort and the page", () => {
    expect(
      courseQueryOf({ filter: "all", sort: "recent", layout: "grid", q: "", page: 1 }),
    ).toEqual({
      progress: undefined,
      search: undefined,
      sort: "-lastActivityAt",
      page: 1,
      pageSize: DASHBOARD_PAGE_SIZE,
    });
    expect(
      courseQueryOf({ filter: "inprogress", sort: "progress", layout: "list", q: "", page: 3 }),
    ).toMatchObject({ progress: "in_progress", sort: "-progress", page: 3 });
    expect(
      courseQueryOf({ filter: "completed", sort: "title", layout: "grid", q: "", page: 1 }),
    ).toMatchObject({ progress: "completed", sort: "title" });
  });
});
