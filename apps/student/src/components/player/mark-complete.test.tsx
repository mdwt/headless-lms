// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const refresh = vi.hoisted(() => vi.fn());
const showToast = vi.hoisted(() => vi.fn());
const completed = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => {
  const router = { push: vi.fn(), refresh };
  return { useRouter: () => router };
});
vi.mock("@/lib/format", () => import("../../lib/format"));
vi.mock("@/lib/progress", () => import("../../lib/progress"));
vi.mock("@/lib/store", () => ({ useApp: () => ({ showToast }) }));
vi.mock("@/lib/api/client-sdk", () => ({ ensureClientSdk() {} }));
vi.mock("@/lib/progress-reporter", () => ({
  progressReporter: ({ activity }: { activity: string }) => ({
    opened() {},
    report: async () => null,
    completed: () => completed(activity),
  }),
}));
vi.mock("@/lib/video-tracking", () => ({
  createVideoTracker: () => ({ flush: () => [], handleEvent() {} }),
  flushKeepalive() {},
  recordSessionItems() {},
}));
vi.mock("@/editor-media.config", () => ({
  default: { MediaProvider: ({ children }: { children: unknown }) => children },
}));
vi.mock("./player-header", () => ({ PlayerHeader: () => null }));
vi.mock("./curriculum-sidebar", () => ({ CurriculumSidebar: () => null }));
vi.mock("./content/content-area", () => ({
  ContentArea: ({ node }: { node: string }) => <article>{node}</article>,
}));
vi.mock("./discussion/discussion-panel", () => ({ DiscussionPanel: () => null }));
vi.mock("./use-viewport", () => ({ useIsNarrow: () => false }));

import { CoursePlayer, type CoursePlayerProps } from "./course-player";

const course = {
  id: "course_1",
  title: "Course",
  modules: [{ id: "module_1", title: "Module", lessons: [{ id: "one" }, { id: "two" }] }],
} as unknown as CoursePlayerProps["course"];

let root: Root;
let answer: (value: string) => Promise<void>;

const buttons = () => [...document.querySelectorAll("button")];
const press = (label: string) =>
  act(async () =>
    buttons()
      .find((b) => b.textContent!.startsWith(label))!
      .click(),
  );
const mark = () =>
  buttons()
    .map((b) => b.textContent)
    .find((text) => text === "Completed" || text === "Mark as complete");
const lesson = () => document.querySelector("article")!.textContent;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  refresh.mockReset();
  showToast.mockReset();
  completed.mockReset().mockImplementation(
    () =>
      new Promise((resolve) => {
        answer = (value) => act(async () => resolve(value));
      }),
  );
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root.render(
      <CoursePlayer
        course={course}
        initialLessonId="one"
        orgName="School"
        orgUserId="user_1"
        renderedContent={{ one: "Content of one", two: "Content of two" }}
        studentName="Student"
      />,
    ),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const wait = () => act(async () => vi.advanceTimersByTime(1000));

it("shows the lesson as completed at the press, and moves on once the server agrees", async () => {
  await press("Mark as complete");
  expect(mark()).toBe("Completed");
  await wait();
  expect(lesson()).toBe("Content of one");

  await answer("completed");
  expect(showToast).toHaveBeenCalledWith("Lesson completed");
  await wait();
  expect(lesson()).toBe("Content of two");
});

it("stays on the lesson the student opened while the answer was on its way", async () => {
  await press("Mark as complete");
  await press("Next");
  expect(lesson()).toBe("Content of two");
  await press("Previous");
  await press("Next");
  await answer("completed");
  await wait();
  expect(lesson()).toBe("Content of two");
  expect(showToast.mock.calls).toEqual([["Lesson completed"]]);
});

it.each([
  ["refused", "This lesson is no longer open to you.", 1],
  ["failed", "Could not save. Try again.", 0],
  ["in-progress", "There is more to do before this lesson is complete.", 0],
])("puts the lesson back and says why when the answer is %s", async (value, message, refreshes) => {
  await press("Mark as complete");
  await answer(value);
  expect(mark()).toBe("Mark as complete");
  expect(showToast.mock.calls).toEqual([[message]]);
  expect(refresh).toHaveBeenCalledTimes(refreshes);
  await wait();
  expect(lesson()).toBe("Content of one");
});
