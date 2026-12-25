import { describe, expect, it } from "vitest";

import { courseFormSchema } from "./course-form-schema";

describe("course form", () => {
  it("allows a course with no category", () => {
    const parsed = courseFormSchema.safeParse({ title: "Foundations", category: "" });
    expect(parsed.success).toBe(true);
  });

  it("rejects a category longer than 100 characters", () => {
    const parsed = courseFormSchema.safeParse({ title: "Foundations", category: "x".repeat(101) });
    expect(parsed.success).toBe(false);
  });
});
