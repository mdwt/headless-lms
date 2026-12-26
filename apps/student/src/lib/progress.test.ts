import { describe, expect, it } from "vitest";

import { coursePercent, isLessonLocked, isNextLessonLocked, percentOf } from "./progress";
import type { Completion, Course, Lesson } from "./types";

function lesson(id: string, order: number): Lesson {
  return { id, title: id, order, content: null, assetUrls: {} };
}

const course: Course = {
  id: "crs_1",
  title: "Wheel throwing",
  description: "",
  category: "Craft",
  tone: "indigo",
  modules: [
    { id: "m1", title: "Week 1", order: 0, lessons: [lesson("a", 0), lesson("b", 1)] },
    { id: "m2", title: "Week 2", order: 1, lessons: [lesson("c", 0), lesson("d", 1)] },
  ],
};

describe("coursePercent", () => {
  it("counts completed lessons over all lessons, as the course row does", () => {
    expect(coursePercent(course, { a: "completed", b: "in-progress" })).toBe(25);
    expect(coursePercent(course, { a: "completed", b: "completed", c: "completed" })).toBe(75);
    expect(coursePercent(course, {})).toBe(0);
  });

  it("is 0 without lessons and never passes 100", () => {
    expect(percentOf(0, 0)).toBe(0);
    expect(percentOf(5, 4)).toBe(100);
    expect(percentOf(1, 3)).toBe(33);
  });
});

describe("isLessonLocked", () => {
  const locked = (id: string, completion: Completion) =>
    isLessonLocked(course, id, completion, "", true);

  it("keeps a completed lesson open behind one that is not completed", () => {
    const completion: Completion = { a: "completed", c: "completed" };
    expect(locked("a", completion)).toBe(false);
    expect(locked("b", completion)).toBe(false);
    expect(locked("c", completion)).toBe(false);
    expect(locked("d", completion)).toBe(true);
  });

  it("locks nothing once every lesson is completed", () => {
    const completion: Completion = {
      a: "completed",
      b: "completed",
      c: "completed",
      d: "completed",
    };
    expect(["a", "b", "c", "d"].filter((id) => locked(id, completion))).toEqual([]);
  });
});

describe("isNextLessonLocked", () => {
  it("opens a completed next lesson before the current one is completed", () => {
    expect(isNextLessonLocked(course, "b", { a: "completed", c: "completed" }, true)).toBe(false);
  });

  it("locks the next lesson until the current one is completed", () => {
    expect(isNextLessonLocked(course, "a", { a: "in-progress" }, true)).toBe(true);
    expect(isNextLessonLocked(course, "a", { a: "completed" }, true)).toBe(false);
  });

  it("locks the next lesson while an earlier one is not completed", () => {
    expect(isNextLessonLocked(course, "b", { b: "completed" }, true)).toBe(true);
    expect(isNextLessonLocked(course, "b", { a: "completed", b: "completed" }, true)).toBe(false);
  });

  it("never locks without sequential locking or after the last lesson", () => {
    expect(isNextLessonLocked(course, "a", {}, false)).toBe(false);
    expect(isNextLessonLocked(course, "d", {}, true)).toBe(false);
  });
});
