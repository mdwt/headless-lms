import { describe, expect, it } from "vitest";

import { coursePercent, percentOf } from "./progress";
import type { Course, Lesson } from "./types";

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
