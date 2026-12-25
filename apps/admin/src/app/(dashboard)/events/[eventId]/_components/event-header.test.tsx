// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PermissionsProvider } from "@/lib/auth/permissions-context";
import type { EventItem } from "@/lib/api/types";

const eventCalendarAction = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("../../actions", () => ({ eventCalendarAction }));
vi.mock("sonner", () => ({ toast }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  unstable_rethrow: () => undefined,
  usePathname: () => "/events/evt_1",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));

import { EventHeader } from "./event-header";

const event = {
  id: "evt_1",
  title: "Open day",
  status: "published",
  startsAt: "2026-06-01T10:00:00.000Z",
  endsAt: "2026-06-01T11:00:00.000Z",
  timeZone: "UTC",
  settings: { capacity: null, notifications: true },
} as unknown as EventItem;

let root: Root;

const CALENDAR = "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n";
let saved: { name: string; href: string; isInPage: boolean }[];
let blobs: Blob[];

const link = () => document.querySelector<HTMLAnchorElement>("a[download]")!;
const click = (init: MouseEventInit = {}) => {
  const press = new MouseEvent("click", { bubbles: true, cancelable: true, ...init });
  let isLeft = false;
  const stay = (e: Event) => {
    isLeft = !e.defaultPrevented;
    e.preventDefault();
  };
  window.addEventListener("click", stay, { once: true });
  link().dispatchEvent(press);
  window.removeEventListener("click", stay);
  return isLeft;
};

beforeEach(async () => {
  vi.clearAllMocks();
  eventCalendarAction.mockResolvedValue({ text: CALENDAR });
  saved = [];
  blobs = [];
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, {
      createObjectURL: (blob: Blob) => `blob:test/${blobs.push(blob)}`,
      revokeObjectURL: vi.fn(),
    }),
  );
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push({ name: this.download, href: this.href, isInPage: this.isConnected });
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root.render(
      <PermissionsProvider permissions={{ org: [], content: {} } as never}>
        <EventHeader event={event} attendees={0} now={Date.parse("2026-05-01")} />
      </PermissionsProvider>,
    ),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the calendar file of an event", () => {
  it("is read with the author's session and saved from the page, without a frame", async () => {
    expect(click()).toBe(false);
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    expect(eventCalendarAction.mock.calls).toEqual([["evt_1"]]);
    expect(saved).toEqual([{ name: "evt_1.ics", href: "blob:test/1", isInPage: true }]);
    expect(blobs[0]!.type).toBe("text/calendar");
    expect(blobs[0]!.size).toBe(CALENDAR.length);
    expect(document.querySelector("iframe")).toBeNull();
    expect(document.querySelectorAll("a[download]")).toHaveLength(1);
  });

  it.each(["ctrlKey", "metaKey", "shiftKey", "altKey"])(
    "is left to the browser when %s is held",
    (key) => {
      expect(click({ [key]: true })).toBe(true);
      expect(eventCalendarAction).not.toHaveBeenCalled();
    },
  );

  it("is read once for two presses in a row", async () => {
    click();
    click();
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    expect(eventCalendarAction).toHaveBeenCalledTimes(1);
    click();
    await vi.waitFor(() => expect(saved).toHaveLength(2));
  });

  it.each([
    ["refused", async () => ({ refused: "Event not found", status: 404 }), "Event not found"],
    [
      "lost",
      () => Promise.reject(new TypeError("Failed to fetch")),
      "We couldn't reach the server. Try again in a moment.",
    ],
  ])("says why nothing was saved when the read is %s", async (_, answer, description) => {
    eventCalendarAction.mockImplementation(answer);
    expect(click()).toBe(false);
    await vi.waitFor(() =>
      expect(toast.error.mock.calls).toEqual([
        ["Couldn't download the calendar file", { description }],
      ]),
    );
    expect(saved).toEqual([]);
  });
});
