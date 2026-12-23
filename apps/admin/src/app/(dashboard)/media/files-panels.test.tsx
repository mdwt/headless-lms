// @vitest-environment jsdom
import { act, type ComponentProps, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Asset } from "@/lib/api/types";

import type { Attachment } from "./attach-upload";

const api = vi.hoisted(() => ({ add: vi.fn(), read: vi.fn() }));
const refresh = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  loading: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("next/navigation", () => ({
  unstable_rethrow: () => undefined,
  useRouter: () => ({ refresh }),
}));
vi.mock("../events/actions", () => ({
  addEventAssetAction: api.add,
  eventFilesAction: api.read,
}));
vi.mock("../downloads/actions", () => ({
  addDownloadAssetAction: api.add,
  downloadFilesAction: api.read,
}));
vi.mock("./library-session-provider", async () => {
  const { attachUpload } = await import("./attach-upload");
  const asset = { id: "ast_new", status: "ready", host: "storage" } as Asset;
  return {
    useUploads: () => ({
      uploadAndAttach: (file: File, attachment: Attachment) =>
        attachUpload(file, attachment, {
          send: async () => asset,
          confirm: vi.fn(),
          remove: vi.fn(),
        }),
    }),
  };
});

import { DownloadAssetsPanel } from "../downloads/[downloadId]/_components/download-assets-panel";
import { EventFilesPanel } from "../events/[eventId]/_components/event-assets-panel";

type Files = ComponentProps<typeof EventFilesPanel>["assets"] &
  ComponentProps<typeof DownloadAssetsPanel>["assets"];

const filesOf = (...names: string[]) =>
  names.map((name) => ({
    assetId: `ast_${name}`,
    filename: `${name}.pdf`,
    displayName: null,
    size: 1,
    contentType: "application/pdf",
  })) as unknown as Files;
const CONFLICT = { refused: "The API's own reason", status: 409, code: "conflict" };
const GONE = { refused: "Event not found", status: 404, code: "not_found" };
const UNREACHABLE = "We couldn't reach the server. Try again in a moment.";

let root: Root;

const panels: [string, (files: Files) => ReactNode][] = [
  ["an event", (files) => <EventFilesPanel eventId="evt_1" assets={files} canEdit />],
  ["a download", (files) => <DownloadAssetsPanel downloadId="dl_1" assets={files} canEdit />],
];

const choose = () =>
  act(async () => {
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, "files", { value: [new File(["1"], "new.pdf")] });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
const tryAgain = () =>
  act(async () => toast.info.mock.calls.at(-1)![1].action.onClick(new Event("click")));
const shown = () => document.body.textContent;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  for (const mock of [...Object.values(api), ...Object.values(toast), refresh]) mock.mockReset();
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe.each(panels)("a conflict on adding a file to %s", (_, panel) => {
  const open = () => act(async () => root.render(panel(filesOf("old"))));

  describe.each([
    ["the first time", choose],
    [
      "on a retry",
      async () => {
        api.add.mockRejectedValueOnce(new TypeError("Failed to fetch"));
        await choose();
        expect(toast.info.mock.calls[0]![0]).toBe("Couldn't add file");
        await tryAgain();
      },
    ],
  ])("%s", (_when, attach) => {
    it("is an added file when the item holds it", async () => {
      api.add.mockResolvedValue(CONFLICT);
      api.read.mockResolvedValue(filesOf("old", "new"));
      await open();
      await attach();
      expect(toast.success.mock.calls.map(([title]) => title)).toEqual(["File added"]);
      expect(toast.error).not.toHaveBeenCalled();
      expect(shown()).toContain("new.pdf");
      expect(refresh).toHaveBeenCalledTimes(1);
    });

    it("is refused with the API's reason when the item does not hold it", async () => {
      api.add.mockResolvedValue(CONFLICT);
      api.read.mockResolvedValue(filesOf("old"));
      await open();
      await attach();
      expect(toast.success).not.toHaveBeenCalled();
      expect(toast.error.mock.calls).toMatchObject([
        ["Couldn't add file", { description: CONFLICT.refused }],
      ]);
      expect(shown()).not.toContain("new.pdf");
    });

    it("is not called added when the item cannot be read", async () => {
      api.add.mockResolvedValue(CONFLICT);
      api.read.mockResolvedValue(GONE);
      await open();
      await attach();
      expect(toast.success).not.toHaveBeenCalled();
      expect(toast.error.mock.calls).toMatchObject([
        ["Couldn't add file", { description: GONE.refused }],
      ]);
    });

    it("can be tried again when the answer about the files is lost", async () => {
      api.add.mockResolvedValue(CONFLICT);
      api.read.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      await open();
      await attach();
      expect(toast.success).not.toHaveBeenCalled();
      expect(toast.info.mock.calls.at(-1)).toMatchObject([
        "Couldn't add file",
        { description: expect.stringContaining(UNREACHABLE) },
      ]);
      api.read.mockResolvedValue(filesOf("old", "new"));
      await tryAgain();
      expect(toast.success.mock.calls.map(([title]) => title)).toEqual(["File added"]);
    });
  });

  it("asks for a fresh page itself, which an answered add does not need", async () => {
    api.add.mockResolvedValue(filesOf("old", "new"));
    await open();
    await choose();
    expect(shown()).toContain("new.pdf");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("is the only refusal that is looked into", async () => {
    api.add.mockResolvedValue(GONE);
    await open();
    await choose();
    expect(api.read).not.toHaveBeenCalled();
    expect(toast.error.mock.calls).toMatchObject([
      ["Couldn't add file", { description: GONE.refused }],
    ]);
  });
});
