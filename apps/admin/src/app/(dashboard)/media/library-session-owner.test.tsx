// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const signedIn = vi.hoisted(() => ({ userId: "usr_1", organizationId: "org_1" }));
const send = vi.hoisted(() => vi.fn());
vi.mock("./upload-to-storage", () => ({
  backgroundCalls: { send, wait: vi.fn(), read: vi.fn() },
}));
vi.mock("./actions", () => ({ listAssetsAction: vi.fn() }));
vi.mock("@/lib/auth/server-session", () => ({
  getServerSession: async () => ({
    status: "authenticated",
    user: { id: signedIn.userId, name: "A", email: "a@test", image: null },
    organization: { id: signedIn.organizationId, name: "Org", slug: "org" },
  }),
}));
vi.mock("@/lib/auth/server-permissions", () => ({
  getMyPermissions: async () => ({ org: [], content: {} }),
}));
vi.mock("@/components/app-shell/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => children,
}));

import BuilderLayout from "@/app/(builder)/layout";

import DashboardLayout from "../layout";
import { useLibrarySession } from "./library-session-provider";

const OFFER = {
  id: "o1",
  name: "cover.png",
  text: "Not added yet.",
  closing: "stays in the library.",
  label: "Check again",
  isBusy: false,
  press: () => {},
};
const clip = new File(["12345"], "clip.mp4", { type: "video/mp4" });

let root: Root;
let signals: AbortSignal[];

function Page() {
  const session = useLibrarySession();
  return (
    <>
      <button type="button" onClick={() => void session.send(clip)}>
        Send
      </button>
      <button type="button" onClick={() => session.offer(OFFER)}>
        Offer
      </button>
    </>
  );
}

const press = (label: string) =>
  act(async () => {
    [...document.querySelectorAll("button")].find((b) => b.textContent === label)!.click();
  });
const upload = () => press("Send");
const tray = () => document.querySelector('[aria-label="Uploads"]')?.textContent ?? null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  signals = [];
  send.mockImplementation((_file: File, { signal }: { signal: AbortSignal }) => {
    signals.push(signal);
    return new Promise((_resolve, reject) =>
      signal.addEventListener("abort", () => reject(signal.reason)),
    );
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe.each([
  ["dashboard", DashboardLayout],
  ["builder", BuilderLayout],
])("the uploads of the %s", (name, Layout) => {
  const show = async (userId: string, organizationId: string) => {
    Object.assign(signedIn, { userId: `${name} ${userId}`, organizationId });
    const layout = await Layout({ children: <Page /> });
    await act(async () => root.render(layout));
  };

  it.each([
    ["person", "usr_2", "org_1"],
    ["organization", "usr_1", "org_2"],
  ])("stop when the layout is rendered for another %s", async (_, userId, organizationId) => {
    await show("usr_1", "org_1");
    await upload();
    await show("usr_1", "org_1");
    expect(tray()).toContain("Uploading 1");
    expect(signals.map((signal) => signal.aborted)).toEqual([false]);

    await show(userId, organizationId);
    expect(tray()).toBeNull();
    expect(signals.map((signal) => signal.aborted)).toEqual([true]);

    await upload();
    expect(tray()).toContain("Uploading 1");
  });
});

describe("a file that waits to be finished", () => {
  it("follows the author from the dashboard to the builder and back, and no one else", async () => {
    const show = async (Layout: typeof DashboardLayout, userId: string) => {
      signedIn.userId = userId;
      const layout = await Layout({ children: <Page /> });
      await act(async () => root.unmount());
      root = createRoot(document.body.appendChild(document.createElement("div")));
      await act(async () => root.render(layout));
    };
    await show(DashboardLayout, "waiting usr_1");
    await press("Offer");
    await show(BuilderLayout, "waiting usr_1");
    expect(tray()).toContain("1 to finish");
    await show(DashboardLayout, "waiting usr_1");
    expect(tray()).toContain("Check again");
    await show(DashboardLayout, "waiting usr_2");
    expect(tray()).toBeNull();
  });
});
