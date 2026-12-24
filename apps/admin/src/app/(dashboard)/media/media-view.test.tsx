// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { PermissionsProvider } from "@/lib/auth/permissions-context";
import type { Asset, UploadTicket } from "@/lib/api/types";

const upload = vi.hoisted(() => ({ uploadToLibrary: vi.fn(), waitUntilReady: vi.fn() }));
vi.mock("./upload-to-storage", () => ({
  backgroundCalls: {
    send: (...given: unknown[]) => upload.uploadToLibrary(...given),
    wait: (...given: unknown[]) => upload.waitUntilReady(...given),
    read: async () => ({ refused: "down", status: 502 }),
  },
}));
vi.mock("./actions", () => ({
  deleteAssetAction: vi.fn(),
  getAssetAction: vi.fn(async () => ({ refused: "down", status: 502 })),
  listAssetsAction: vi.fn(async () => ({ refused: "down", status: 502 })),
}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  usePathname: () => "/media",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { LibrarySessionProvider } from "./library-session-provider";
import { MediaView } from "./media-view";

const row = (id: string, patch: Partial<Asset> = {}) =>
  ({
    id,
    kind: "video",
    host: "cloudflare",
    contentType: "video/mp4",
    filename: `${id}.mp4`,
    size: 5,
    status: "pending",
    url: null,
    updatedAt: "2026-01-01",
    ...patch,
  }) as Asset;
const rows = [row("ast_1"), row("ast_2")];
const params = { page: 1, pageSize: 24 };
const permissions = { org: ["media:read", "media:write"], content: {} } as never;

let root: Root;
let owner = 0;

const show = (isLibrary: boolean, by = owner) =>
  act(async () =>
    root.render(
      <TooltipProvider>
        <PermissionsProvider permissions={permissions}>
          <LibrarySessionProvider key={by} owner={`usr_${by}`}>
            {isLibrary ? <MediaView rows={rows} total={2} params={params} /> : <p>Students</p>}
          </LibrarySessionProvider>
        </PermissionsProvider>
      </TooltipProvider>,
    ),
  );

async function choose(file: File) {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
}

const tray = () => document.querySelector('[aria-label="Uploads"]')?.textContent ?? null;
const labels = () =>
  [...document.querySelectorAll(".group p + p")].map((label) => label.textContent);
const leavesFreely = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  owner++;
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const clip = new File(["12345"], "ast_1.mp4", { type: "video/mp4" });

describe("the media library", () => {
  it("marks as sent only the pending file this session sent", async () => {
    upload.uploadToLibrary.mockResolvedValue(rows[0]);
    upload.waitUntilReady.mockResolvedValue({
      refused: "x",
      code: "upload_unconfirmed",
      assetId: "ast_1",
    });
    await show(true);
    expect(labels()).toEqual(["Waiting for upload", "Waiting for upload"]);
    await choose(clip);
    expect(labels()).toEqual(["Sent, not confirmed yet", "Waiting for upload"]);
  });

  it("keeps the tray on other pages and asks before the tab closes while a file is sent", async () => {
    let sent = () => {};
    upload.uploadToLibrary.mockImplementation((_file, { onTicket, onSent }) => {
      onTicket({ asset: rows[0], protocol: "tus" } as UploadTicket);
      return new Promise((resolve) => {
        sent = () => {
          onSent();
          resolve(rows[0]);
        };
      });
    });
    upload.waitUntilReady.mockReturnValue(new Promise(() => {}));
    await show(true);
    expect(leavesFreely()).toBe(true);
    await choose(clip);
    expect(leavesFreely()).toBe(false);

    await show(false);
    expect(document.body.textContent).toContain("Students");
    expect(tray()).toContain("Uploading 1");
    expect(leavesFreely()).toBe(false);

    await act(async () => sent());
    expect(tray()).toContain("Confirming the upload");
    expect(leavesFreely()).toBe(true);

    await show(true);
    expect(labels()).toHaveLength(2);
    expect(tray()).toContain("Confirming the upload");
  });

  it("hands the tray to the next layout of the same author, and to no one else", async () => {
    let signal: AbortSignal | undefined;
    upload.uploadToLibrary.mockImplementation((_file, options) => {
      signal = options.signal;
      return new Promise((_resolve, reject) =>
        signal!.addEventListener("abort", () => reject(signal!.reason)),
      );
    });
    await show(true);
    await choose(clip);
    await act(async () => root.render(<p>Login</p>));
    expect(tray()).toBeNull();

    await show(false);
    expect(tray()).toContain("ast_1.mp4");
    expect(signal!.aborted).toBe(false);

    await act(async () => root.render(<p>Login</p>));
    await show(false, ++owner);
    expect(tray()).toBeNull();
    expect(signal!.aborted).toBe(true);
  });
});
