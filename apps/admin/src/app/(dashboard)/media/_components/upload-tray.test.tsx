// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { publishHeight } from "@/lib/publish-height";

import type { UploadItem } from "../library-session";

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

function Tray({ uploads }: { uploads: UploadItem[] }) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  return (
    <UploadTray
      uploads={uploads}
      isCollapsed={isCollapsed}
      onCollapse={setIsCollapsed}
      onDismiss={() => {}}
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
