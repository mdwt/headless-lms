// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { publishHeight } from "@/lib/publish-height";

import type { Offer } from "../attach-upload";
import { createLibrarySession, type LibraryCalls, type UploadItem } from "../library-session";

import { UploadTray } from "./upload-tray";

const OFFLINE = "clip.mp4: You are offline. The upload goes on when the connection is back.";

let root: Root;
let resized: () => void;
let trayHeight = 0;
let isOnline = true;

const upload = (patch: Partial<UploadItem> = {}): UploadItem => ({
  id: "u0",
  assetId: "ast_1",
  name: "clip.mp4",
  resumes: true,
  progress: 0.4,
  percent: null,
  reason: null,
  status: "uploading",
  ...patch,
});

const waiting = (patch: Partial<Offer> = {}): Offer => ({
  id: "o0",
  name: "cover.png",
  text: "The file was sent but is not added to the event yet.",
  closing: "stays in the library but is not added to the event.",
  label: "Check again",
  isBusy: false,
  press: () => {},
  ...patch,
});
const withdrawn = vi.fn();
const dismissed = vi.fn();

function Tray({ uploads, offers = [] }: { uploads: UploadItem[]; offers?: Offer[] }) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  return (
    <UploadTray
      uploads={uploads}
      offers={offers}
      isCollapsed={isCollapsed}
      onCollapse={setIsCollapsed}
      onDismiss={dismissed}
      onWithdraw={({ id }) => withdrawn(id)}
    />
  );
}

const show = (...uploads: UploadItem[]) => act(async () => root.render(<Tray uploads={uploads} />));
const connection = (online: boolean) =>
  act(async () => {
    isOnline = online;
    window.dispatchEvent(new Event(online ? "online" : "offline"));
  });
const header = () => document.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
const press = () => act(async () => header().click());
const dismissals = () =>
  [...document.querySelectorAll('button[aria-label^="Dismiss"]')].map((button) =>
    button.getAttribute("aria-label"),
  );
const room = () => document.documentElement.style.getPropertyValue("--upload-tray-room");
const line = () => document.querySelector('[role="status"]')!;

beforeEach(() => {
  withdrawn.mockClear();
  dismissed.mockClear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(notify: () => void) {
        resized = notify;
      }
      observe() {
        resized();
      }
      disconnect() {}
    },
  );
  document.documentElement.style.fontSize = "16px";
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => trayHeight);
  isOnline = true;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => isOnline);
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the state line of an upload", () => {
  it("is one live region from the send to the end, and names the file", async () => {
    await show(upload());
    const region = line();
    expect(region.textContent).toBe("clip.mp4: Uploading");

    for (const [patch, text] of [
      [{ status: "confirming" }, "clip.mp4: Confirming the upload"],
      [{ status: "processing", percent: 40 }, "clip.mp4: Processing 40%"],
      [{ status: "later", reason: "Not confirmed" }, "clip.mp4: Not confirmed"],
    ] as const) {
      await show(upload(patch));
      expect(line()).toBe(region);
      expect(region.textContent).toBe(text);
    }
  });

  it("says that the upload waits while the browser is offline", async () => {
    await show(upload());
    await connection(false);
    expect(line().textContent).toBe(OFFLINE);
    expect(line().classList).not.toContain("sr-only");
    await connection(true);
    expect(line().textContent).toBe("clip.mp4: Uploading");
  });

  it("can be dismissed by name once the bytes are sent", async () => {
    await show(upload(), upload({ id: "u1", name: "b.mp4", status: "confirming" }));
    expect(dismissals()).toEqual(["Dismiss b.mp4"]);
  });
});

describe("stopping an upload", () => {
  const button = (label: string) =>
    [...document.querySelectorAll("button")].find(
      (b) => (b.getAttribute("aria-label") ?? b.textContent) === label,
    );
  const click = (label: string) => act(async () => button(label)!.click());

  it("is offered while the bytes are sent, and asks before it stops", async () => {
    await show(upload());
    expect(dismissals()).toEqual([]);

    await click("Stop the upload of clip.mp4");
    expect(dismissed).not.toHaveBeenCalled();

    await click("Keep uploading");
    expect(dismissed).not.toHaveBeenCalled();

    await click("Stop the upload of clip.mp4");
    await click("Stop upload");
    expect(dismissed.mock.calls).toEqual([["u0"]]);
  });

  it("is not offered once the bytes are sent", async () => {
    await show(upload({ status: "processing", percent: 40 }));
    expect(button("Stop the upload of clip.mp4")).toBeUndefined();
    expect(dismissals()).toEqual(["Dismiss clip.mp4"]);
  });
});

describe("the header of the tray", () => {
  it("collapses the tray and opens it again, and says which it is", async () => {
    await show(upload(), upload({ id: "u1", name: "b.mp4", status: "confirming" }));
    const button = header();
    const list = document.getElementById(button.getAttribute("aria-controls")!)!;
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(list.classList).not.toContain("sr-only");

    await press();
    expect(header()).toBe(button);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.textContent).toBe("Uploading 1");
    expect(button.querySelector(".animate-spin")).not.toBeNull();
    expect(list.classList).toContain("sr-only");
    expect(dismissals()).toEqual([]);

    await press();
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(dismissals()).toEqual(["Dismiss b.mp4"]);
  });

  it("goes on saying each state while the tray is collapsed", async () => {
    await show(upload());
    const region = line();
    await press();
    await show(upload({ status: "processing", percent: 40 }));
    expect(line()).toBe(region);
    expect(region.textContent).toBe("clip.mp4: Processing 40%");
    expect(header().textContent).toBe("Processing 1");

    await show(upload({ status: "error", reason: "Too large" }));
    expect(header().textContent).toBe("1 failed");
  });
});

describe("a failure while the tray is collapsed", () => {
  const failed = upload({ id: "u1", name: "b.mp4", status: "error", reason: "Too large" });

  it.each([
    [[upload(), upload({ id: "u2" }), failed], "Uploading 2, 1 failed"],
    [[upload({ status: "processing" }), failed], "Processing 1, 1 failed"],
    [[failed, { ...failed, id: "u2" }], "2 failed"],
    [[upload({ status: "done" })], "Uploads"],
  ])("is counted in the header beside the rest (%#)", async (uploads, text) => {
    await show(...uploads);
    await press();
    expect(header().textContent).toBe(text);
    expect(header().getAttribute("aria-label")).toBeNull();
  });
});

describe("a file that waits to be finished", () => {
  const wait = (offers: Offer[], uploads: UploadItem[] = []) =>
    act(async () => root.render(<Tray uploads={uploads} offers={offers} />));
  const button = (label: string) =>
    [...document.querySelectorAll("button")].find(
      (b) => (b.getAttribute("aria-label") ?? b.textContent) === label,
    );
  const click = (label: string) => act(async () => button(label)!.click());
  const region = () => document.querySelector('[role="status"][aria-live="polite"]')!;

  it("is said in a region that was there before it, and again when its text changes", async () => {
    await wait([]);
    const said = region();
    expect(said.textContent).toBe("");
    await wait([waiting()]);
    expect(region()).toBe(said);
    expect(said.textContent).toBe(
      "cover.png: The file was sent but is not added to the event yet.",
    );
    expect(said.getAttribute("aria-atomic")).toBe("false");
    await wait([waiting({ text: "Checking the file", isBusy: true })]);
    expect(said.textContent).toBe("cover.png: Checking the file");
  });

  it("is put aside with the tray and brought back, and stays counted", async () => {
    const press = vi.fn();
    await wait([waiting({ press })]);
    expect(header().textContent).toBe("1 to finish");
    await act(async () => header().click());
    expect(button("Check again: cover.png")).toBeUndefined();
    expect(button("Dismiss cover.png")).toBeUndefined();
    expect(header().textContent).toBe("1 to finish");
    expect(withdrawn).not.toHaveBeenCalled();
    await act(async () => header().click());
    await click("Check again: cover.png");
    expect(press).toHaveBeenCalledTimes(1);
  });

  it("is counted beside the uploads", async () => {
    const failed = upload({ id: "u1", status: "error", reason: "Too large" });
    await wait([waiting(), waiting({ id: "o1" })], [upload(), failed]);
    expect(header().textContent).toBe("Uploading 1, 2 to finish, 1 failed");
    await wait([waiting()], [failed]);
    expect(header().textContent).toBe("1 to finish, 1 failed");
  });

  it("keeps the focus on its button while it is tried, and takes no second press", async () => {
    const press = vi.fn();
    await wait([waiting({ press })]);
    const pressed = button("Check again: cover.png")!;
    pressed.focus();
    await wait([waiting({ press, isBusy: true, text: "Checking the file" })]);
    expect(document.activeElement).toBe(pressed);
    expect(pressed.getAttribute("aria-disabled")).toBe("true");
    await act(async () => pressed.click());
    expect(press).not.toHaveBeenCalled();
    expect(button("Dismiss cover.png")).toBeUndefined();
  });

  it("is given up only after a question that says what it costs", async () => {
    await wait([waiting()]);
    await click("Dismiss cover.png");
    const dialog = () => document.querySelector('[role="dialog"]');
    expect(dialog()!.textContent).toContain(
      "cover.png stays in the library but is not added to the event.",
    );
    await click("Cancel");
    expect(dialog()).toBeNull();
    expect(withdrawn).not.toHaveBeenCalled();
    await click("Dismiss cover.png");
    await click("Dismiss file");
    expect(withdrawn.mock.calls).toEqual([["o0"]]);
    expect(dialog()).toBeNull();
  });

  it("is given up alone when another file has taken its place under the question", async () => {
    const session = createLibrarySession({} as LibraryCalls);
    const field = "cover-evt_1";
    const showOffers = () =>
      act(async () =>
        root.render(
          <UploadTray
            uploads={[]}
            offers={session.state().offers}
            isCollapsed={false}
            onCollapse={() => {}}
            onDismiss={() => {}}
            onWithdraw={session.withdraw}
          />,
        ),
      );
    session.offer(waiting({ field, name: "first.png" }));
    await showOffers();
    await click("Dismiss first.png");
    session.offer(waiting({ id: "o1", field, name: "second.png" }));
    await showOffers();
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain("first.png");
    await click("Dismiss file");
    expect(session.state().offers).toMatchObject([{ id: "o1", name: "second.png" }]);
  });
});

describe("the room the page keeps for the tray", () => {
  it("is as high as the tray and the gap below it, and goes with it", async () => {
    trayHeight = 180;
    await show(upload());
    expect(room()).toBe("196px");
    trayHeight = 36;
    resized();
    expect(room()).toBe("52px");
    await show();
    expect(room()).toBe("");
  });

  it("starts above the page's bottom bar, and at the page's edge without one", async () => {
    const height = () => document.documentElement.style.getPropertyValue("--bottom-bar-height");
    const bar = publishHeight("--bottom-bar-height");
    const place = "bottom-[calc(1rem+var(--bottom-bar-height,0px))]";
    trayHeight = 69;
    await act(async () =>
      root.render(
        <>
          <nav ref={bar} />
          <Tray uploads={[upload()]} />
        </>,
      ),
    );
    expect(height()).toBe("69px");
    expect(document.querySelector('[aria-label="Uploads"]')!.classList).toContain(place);
    await show(upload());
    expect(height()).toBe("");
    expect(document.querySelector('[aria-label="Uploads"]')!.classList).toContain(place);
  });
});
