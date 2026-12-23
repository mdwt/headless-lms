// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const steps = vi.hoisted(() => [] as string[]);
const send = vi.hoisted(() => vi.fn());
const signOut = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/auth/client", () => ({ signOut }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ replace: (to: string) => steps.push(to) }),
}));
vi.mock("@/app/(dashboard)/media/upload-to-storage", () => ({
  backgroundCalls: { send, wait: () => new Promise(() => {}), read: vi.fn() },
}));
vi.mock("@/app/(dashboard)/media/actions", () => ({ listAssetsAction: vi.fn() }));

import {
  LibrarySessionProvider,
  useLibrarySession,
} from "@/app/(dashboard)/media/library-session-provider";

import { useSignOut } from "./use-sign-out";

let root: Root;
let owner = 0;
let onSent: (() => void)[];
let heard: unknown[];

function Page() {
  const session = useLibrarySession();
  const { ask, pending, dialog } = useSignOut();
  return (
    <>
      <button type="button" onClick={() => void session.send({ name: "clip.mp4" } as File)}>
        Send
      </button>
      <button
        type="button"
        onClick={() =>
          void session
            .follow((options) => send({ name: "cover.png" }, options))
            .then((answer) => heard.push(answer))
        }
      >
        Send a cover
      </button>
      <button type="button" onClick={ask} disabled={pending}>
        Leave
      </button>
      {dialog}
    </>
  );
}

const dialog = () => document.querySelector('[role="dialog"]');
const press = (label: string, within: ParentNode = document) =>
  act(async () => {
    [...within.querySelectorAll("button")].find((b) => b.textContent === label)!.click();
  });

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  onSent = [];
  heard = [];
  toast.error.mockReset();
  signOut.mockReset().mockImplementation(async () => {
    steps.push("signed out");
    return { data: { success: true }, error: null };
  });
  send.mockImplementation(
    (_file: File, options: { signal: AbortSignal; onSent: () => void }) =>
      new Promise((resolve, reject) => {
        onSent.push(() => {
          options.onSent();
          resolve({ id: "ast_1", status: "pending" });
        });
        options.signal.addEventListener("abort", () =>
          setTimeout(() => {
            steps.push("asset removed");
            reject(options.signal.reason);
          }),
        );
      }),
  );
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root.render(
      <LibrarySessionProvider owner={`sign-out ${owner++}`}>
        <Page />
      </LibrarySessionProvider>,
    ),
  );
  await new Promise((resolve) => setTimeout(resolve));
  steps.length = 0;
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("signing out", () => {
  it("asks nothing when no file is sending", async () => {
    await press("Leave");
    expect(dialog()).toBeNull();
    await vi.waitFor(() => expect(steps).toEqual(["signed out", "/login"]));
  });

  it("asks first while a file is sending, and goes on with the upload on Cancel", async () => {
    await press("Send");
    await press("Leave");
    expect(dialog()!.textContent).toContain(
      "A file is still uploading. Signing out stops the upload, and you will need to upload the file again.",
    );
    await press("Cancel", dialog()!);
    expect(dialog()).toBeNull();
    expect(steps).toEqual([]);
    expect(document.querySelector('[aria-label="Uploads"]')!.textContent).toContain("Uploading 1");
  });

  it("removes the assets of the stopped uploads before it signs out", async () => {
    await press("Send");
    await press("Send");
    await press("Leave");
    expect(dialog()!.textContent).toContain("2 files are still uploading.");
    await press("Sign out", dialog()!);
    await vi.waitFor(() =>
      expect(steps).toEqual(["asset removed", "asset removed", "signed out", "/login"]),
    );
  });

  it("counts a file sent from a page beside the ones in the tray, and stops both", async () => {
    await press("Send a cover");
    await press("Leave");
    expect(dialog()!.textContent).toContain("A file is still uploading.");
    await press("Cancel", dialog()!);
    await press("Send");
    await press("Leave");
    expect(dialog()!.textContent).toContain("2 files are still uploading.");
    await press("Sign out", dialog()!);
    await vi.waitFor(() =>
      expect(steps).toEqual(["asset removed", "asset removed", "signed out", "/login"]),
    );
  });

  it.each([
    [["Send"], "Stopping the upload and signing out."],
    [["Send", "Send a cover"], "Stopping 2 uploads and signing out."],
  ])("says from the press to the login page that it stops %j", async (sends, text) => {
    for (const label of sends) await press(label);
    await press("Leave");
    await press("Sign out", dialog()!);
    expect(dialog()!.textContent).toContain(text);
    await vi.waitFor(() => expect(steps).toContain("/login"));
    await act(async () => {});
    expect(heard).toEqual([]);
    expect(dialog()!.textContent).toContain(text);
    expect(dialog()!.textContent).not.toContain("finished");
  });

  it("announces once that it stops the upload, in a region that was there before", async () => {
    await press("Send");
    await press("Leave");
    const region = dialog()!.querySelector('[role="status"]')!;
    expect(region.textContent).toBe("");
    const said: string[] = [];
    const watch = new MutationObserver(() => said.push(region.textContent!));
    watch.observe(region, { childList: true, characterData: true, subtree: true });
    await press("Sign out", dialog()!);
    await vi.waitFor(() => expect(steps).toContain("/login"));
    await act(async () => {});
    watch.disconnect();
    expect(dialog()!.querySelector('[role="status"]')).toBe(region);
    expect(said).toEqual(["Stopping the upload and signing out."]);
  });

  describe.each([
    [
      "is lost",
      () => Promise.reject(new TypeError("Failed to fetch")),
      "We couldn't reach the server. Try again in a moment.",
    ],
    [
      "is refused",
      async () => ({ data: null, error: { status: 429, message: "Too many requests" } }),
      "Too many requests",
    ],
  ])("when the request %s", (_, answer, description) => {
    const button = (label: string) =>
      [...document.querySelectorAll("button")].find((b) => b.textContent === label)!;
    const reported = () =>
      vi.waitFor(() =>
        expect(toast.error.mock.calls).toEqual([["Couldn't sign out", { description }]]),
      );

    it.each([
      [["Send"], "Signing out did not finish. The upload was stopped."],
      [["Send", "Send a cover"], "Signing out did not finish. 2 uploads were stopped."],
    ])("says so after stopping %j, and can be pressed again", async (sends, text) => {
      signOut.mockImplementationOnce(answer);
      for (const label of sends) await press(label);
      await press("Leave");
      await press("Sign out", dialog()!);
      await reported();
      await act(async () => {});
      expect(dialog()!.textContent).toContain(text);
      expect(dialog()!.querySelector('[role="status"]')!.textContent).toBe("");
      expect(steps).toEqual(sends.map(() => "asset removed"));
      const refused = "The upload was stopped. Upload the file again.";
      expect(heard).toEqual(sends.includes("Send a cover") ? [{ refused }] : []);

      await press("Sign out", dialog()!);
      await vi.waitFor(() => expect(steps.slice(sends.length)).toEqual(["signed out", "/login"]));
    });

    it("can be cancelled, and asks afresh about a later upload", async () => {
      signOut.mockImplementationOnce(answer);
      await press("Send");
      await press("Leave");
      await press("Sign out", dialog()!);
      await reported();
      await act(async () => {});
      await press("Cancel", dialog()!);
      expect(dialog()).toBeNull();
      await press("Send");
      await press("Leave");
      expect(dialog()!.textContent).toContain("A file is still uploading.");
      await act(async () => onSent[1]!());
      expect(dialog()!.textContent).toContain("The upload has finished.");
    });

    it("gives the page its button back when nothing was sending", async () => {
      signOut.mockImplementationOnce(answer);
      await press("Leave");
      await reported();
      await act(async () => {});
      expect(dialog()).toBeNull();
      expect(button("Leave").disabled).toBe(false);
      expect(steps).toEqual([]);
    });
  });

  it("warns before the tab closes while a page sends a file, and not after", async () => {
    const isWarned = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    expect(isWarned()).toBe(false);
    await press("Send a cover");
    expect(isWarned()).toBe(true);
    await act(async () => onSent[0]!());
    expect(isWarned()).toBe(false);
  });

  it("says so when the upload finishes while it asks", async () => {
    await press("Send");
    await press("Leave");
    await act(async () => onSent[0]!());
    expect(dialog()!.textContent).toContain("The upload has finished.");
  });
});
