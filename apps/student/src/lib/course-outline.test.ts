import { describe, expect, it } from "vitest";

import { adaptCourse } from "./adapt";
import { neighbourLessonIds, resumeLesson } from "./progress";
import type { Course as WireCourse, OutlineModule } from "./api/types";

const AT = "2026-11-01T09:00:00.000Z";

const wire = {
  orgId: "org_1",
  id: "crs_1",
  type: "course",
  title: "Wheel Throwing",
  slug: "wheel-throwing",
  description: "",
  status: "published",
  category: "Ceramics",
  thumbnailAssetId: null,
  thumbnailUrl: null,
  settings: { transcriptDownloads: false },
  createdAt: AT,
  updatedAt: AT,
} as WireCourse;

function module(id: string, seq: number, lessons: [string, unknown][]): OutlineModule {
  return {
    orgId: "org_1",
    id,
    courseId: "crs_1",
    title: `Module ${id}`,
    seq,
    createdAt: AT,
    updatedAt: AT,
    activities: lessons.map(([lessonId, settings], i) => ({
      orgId: "org_1",
      id: lessonId,
      moduleId: id,
      courseId: "crs_1",
      seq: i,
      settings: settings as OutlineModule["activities"][number]["settings"],
      createdAt: AT,
      updatedAt: AT,
    })),
  };
}

const outline = [
  module("m1", 0, [
    ["a1", { title: "Centring" }],
    ["a2", { title: "  " }],
  ]),
  module("m2", 1, [["a3", null]]),
  module("m3", 2, []),
];

describe("adaptCourse", () => {
  it("builds the curriculum from the outline, in order, with a title for every lesson", () => {
    const course = adaptCourse(wire, outline);
    expect(course.modules.map((m) => [m.id, m.lessons.map((l) => [l.id, l.title])])).toEqual([
      [
        "m1",
        [
          ["a1", "Centring"],
          ["a2", "Untitled activity"],
        ],
      ],
      ["m2", [["a3", "Untitled activity"]]],
      ["m3", []],
    ]);
  });
});

describe("resumeLesson", () => {
  const course = adaptCourse(wire, outline);

  it("is the first lesson not completed, in course order", () => {
    expect(resumeLesson(course, { a1: "completed", a2: "in-progress" })?.id).toBe("a2");
    expect(resumeLesson(course, { a1: "completed", a2: "completed" })?.id).toBe("a3");
  });

  it("is the first lesson when every lesson is completed", () => {
    expect(resumeLesson(course, { a1: "completed", a2: "completed", a3: "completed" })?.id).toBe(
      "a1",
    );
  });

  it("is nothing for a course without lessons", () => {
    expect(resumeLesson(adaptCourse(wire, [module("m1", 0, [])]), {})).toBeUndefined();
  });
});

describe("neighbourLessonIds", () => {
  const course = adaptCourse(wire, outline);

  it("is the next and the previous lesson, across modules", () => {
    expect(neighbourLessonIds(course, "a2")).toEqual(["a3", "a1"]);
  });

  it("is only the lesson that exists at either end of the course", () => {
    expect(neighbourLessonIds(course, "a1")).toEqual(["a2"]);
    expect(neighbourLessonIds(course, "a3")).toEqual(["a2"]);
  });

  it("is nothing for a lesson not in the course", () => {
    expect(neighbourLessonIds(course, "missing")).toEqual([]);
  });
});
