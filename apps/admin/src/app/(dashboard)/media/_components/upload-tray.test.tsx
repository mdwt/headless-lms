// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { UploadItem } from "../library-session";

import { UploadTray } from "./upload-tray";

const OFFLINE = "clip.mp4: You are offline. The upload goes on when the connection is back.";

let root: Root;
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

const show = (...uploads: UploadItem[]) =>
  act(async () => root.render(<UploadTray uploads={uploads} onDismiss={() => {}} />));
const connection = (online: boolean) =>
  act(async () => {
    isOnline = online;
    window.dispatchEvent(new Event(online ? "online" : "offline"));
  });
const line = () => document.querySelector('[role="status"]')!;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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
    const buttons = [...document.querySelectorAll("button")];
    expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual(["Dismiss b.mp4"]);
  });
});
