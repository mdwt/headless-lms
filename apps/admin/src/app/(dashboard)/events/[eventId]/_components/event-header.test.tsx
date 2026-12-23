// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PermissionsProvider } from "@/lib/auth/permissions-context";
import type { EventItem } from "@/lib/api/types";

vi.mock("../../actions", () => ({}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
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
  return isLeft;
};

beforeEach(async () => {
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
});

describe("the calendar file of an event", () => {
  it("is downloaded in a hidden frame, so the page is not left", () => {
    expect(click()).toBe(false);
    const frame = document.querySelector("iframe")!;
    expect(frame.hidden).toBe(true);
    expect(frame.src).toBe(link().href);
    expect(frame.src).toMatch(/\/api\/events\/evt_1\/calendar$/);
  });

  it("is left to the browser when a key asks for another tab", () => {
    expect(click({ ctrlKey: true })).toBe(true);
    expect(document.querySelector("iframe")).toBeNull();
  });
});
