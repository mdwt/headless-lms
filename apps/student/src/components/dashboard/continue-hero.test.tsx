import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ children, ...props }: ComponentProps<"a">) => <a {...props}>{children}</a>,
}));
vi.mock("@/lib/utils", () => import("../../lib/utils"));
vi.mock("@/lib/dashboard", () => import("../../lib/dashboard"));
vi.mock("@/lib/covers", () => import("../../lib/covers"));
vi.mock("@/components/primitives/course-cover", () => import("../primitives/course-cover"));
vi.mock("@/components/primitives/progress-bar", () => import("../primitives/progress-bar"));
vi.mock("@/components/ui/button", () => import("../ui/button"));

import { ContinueHero } from "./continue-hero";

const show = (lessonCount: number, done: number) =>
  renderToStaticMarkup(
    <ContinueHero
      course={{
        id: "crs_1",
        title: "Wheel throwing",
        description: "",
        category: "Craft",
        tone: "indigo",
        lessonCount,
      }}
      percent={0}
      done={done}
      state="in-progress"
    />,
  );

it.each([
  [12, 11, "11 of 12 lessons complete", "1 lesson left"],
  [12, 10, "10 of 12 lessons complete", "2 lessons left"],
  [1, 0, "0 of 1 lesson complete", "1 lesson left"],
])("counts %i lessons with %i done in words that fit", (lessons, done, complete, left) => {
  const html = show(lessons, done);
  expect(html).toContain(`>${complete}<`);
  expect(html).toContain(`>${left}<`);
});
