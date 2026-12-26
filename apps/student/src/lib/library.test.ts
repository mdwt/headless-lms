import { describe, expect, it, vi } from "vitest";

import type { CourseSummary } from "./api/types";
import { DEFAULT_PARAMS, type courseQueryOf } from "./dashboard";
import { readLibrary } from "./library";

type Query = ReturnType<typeof courseQueryOf>;

function row(id: string, percent: number, lastActivityAt: string | null): CourseSummary {
  return {
    id,
    title: id,
    description: "",
    category: "General",
    lessonCount: 4,
    progress: {
      percent,
      completedLessons: percent / 25,
      startedLessons: percent > 0 ? 1 : 0,
      lastActivityAt,
    },
  } as unknown as CourseSummary;
}

const fresh = row("fresh", 0, null);
const early = row("early", 25, "2026-03-01T08:00:00.000Z");
const late = row("late", 50, "2026-03-04T08:00:00.000Z");
const done = row("done", 100, "2026-03-05T08:00:00.000Z");

const ids = (views: { course: { id: string } }[]) => views.map((view) => view.course.id);

describe("readLibrary", () => {
  it("reads one list when it holds every course, whatever its order", async () => {
    const list = vi.fn(async () => ({ rows: [done, early, fresh, late], total: 4 }));
    const library = await readLibrary({ ...DEFAULT_PARAMS, sort: "title" }, list);
    expect(list).toHaveBeenCalledTimes(1);
    expect(library).toMatchObject({ total: 4, enrolled: 4, inProgress: 2, completed: 1 });
    expect(library.hero?.course.id).toBe("late");
    expect(ids(library.views)).toEqual(["done", "early", "fresh", "late"]);
  });

  it("has no course to continue when none is in progress", async () => {
    const list = vi.fn(async () => ({ rows: [fresh, done], total: 2 }));
    const library = await readLibrary(DEFAULT_PARAMS, list);
    expect(library).toMatchObject({ hero: undefined, inProgress: 0, completed: 1 });
  });

  it.each([{ filter: "completed" as const }, { q: "wheel" }, { page: 2 }])(
    "reads the unfiltered list beside the one shown for %o",
    async (change) => {
      const list = vi.fn(async (query: Query) =>
        query.progress || query.search || query.page > 1
          ? { rows: [done], total: 1 }
          : { rows: [late, early, done], total: 3 },
      );
      const library = await readLibrary({ ...DEFAULT_PARAMS, ...change }, list);
      expect(list).toHaveBeenCalledTimes(2);
      expect(ids(library.views)).toEqual(["done"]);
      expect(library).toMatchObject({ total: 1, enrolled: 3, inProgress: 2, completed: 1 });
      expect(library.hero?.course.id).toBe("late");
    },
  );

  it("asks for the totals only when the courses pass one page", async () => {
    const list = vi.fn(async (query: Query) => {
      if (query.progress === "in_progress") return { rows: [late], total: 9 };
      if (query.progress === "completed") return { rows: [done], total: 7 };
      return { rows: [done, early], total: 30 };
    });
    const library = await readLibrary(DEFAULT_PARAMS, list);
    expect(list).toHaveBeenCalledTimes(3);
    expect(library).toMatchObject({ total: 30, enrolled: 30, inProgress: 9, completed: 7 });
    expect(library.hero?.course.id).toBe("late");
  });
});
