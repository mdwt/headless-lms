import type { ReactElement, ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { expect, it, vi } from "vitest";

import { CoursePlayer, type CoursePlayerProps } from "./course-player";

const shown = vi.hoisted((): ReactElement<{ node: ReactNode }>[] => []);

vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {} }) }));
vi.mock("@/lib/format", () => import("../../lib/format"));
vi.mock("@/lib/progress", () => import("../../lib/progress"));
vi.mock("@/lib/store", () => ({ useApp: () => ({ showToast() {} }) }));
vi.mock("@/lib/api/client-sdk", () => ({ ensureClientSdk() {} }));
vi.mock("@/lib/progress-reporter", () => ({ progressReporter: () => ({}) }));
vi.mock("@/lib/video-tracking", () => ({ createVideoTracker: () => ({}) }));
vi.mock("@/editor-media.config", () => ({
  default: {
    MediaProvider: ({ children }: { children: ReactElement<{ node: ReactNode }> }) => {
      shown.push(children);
      return children;
    },
  },
}));
vi.mock("./player-header", () => ({ PlayerHeader: () => null }));
vi.mock("./curriculum-sidebar", () => ({ CurriculumSidebar: () => null }));
vi.mock("./footer-nav", () => ({ FooterNav: () => null }));
vi.mock("./discussion/discussion-panel", () => ({ DiscussionPanel: () => null }));
vi.mock("./use-viewport", () => ({ useIsNarrow: () => false }));

it("gives the content of each lesson an identity of its own", () => {
  const course = {
    id: "course_1",
    title: "Course",
    modules: [{ id: "module_1", title: "Module", lessons: [{ id: "one" }, { id: "two" }] }],
  } as unknown as CoursePlayerProps["course"];
  const open = (lessonId: string) =>
    renderToString(
      <CoursePlayer
        course={course}
        initialLessonId={lessonId}
        orgName="School"
        orgUserId="user_1"
        renderedContent={{ one: "Content of one", two: "Content of two" }}
        studentName="Student"
      />,
    );

  expect(open("one")).toContain("Content of one");
  expect(open("two")).toContain("Content of two");

  const [one, two] = shown;
  expect(one.type).toBe(two.type);
  expect(one.key).not.toBe(two.key);
});
