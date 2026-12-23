import { redirect } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Refusal } from "@/lib/api/refusal";
import type { Asset } from "@/lib/api/types";

const shown = vi.hoisted(() => [] as Shown[]);
const dismiss = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => {
  const show = (kind: string) => (title: string, options: Omit<Shown, "kind" | "title">) => {
    shown.push({ kind, title, ...options });
    return options.id ?? "toast_1";
  };
  return {
    toast: {
      success: show("success"),
      error: show("error"),
      info: show("info"),
      loading: show("loading"),
      dismiss,
    },
  };
});

import { attachUpload, type AttachCalls } from "./attach-upload";

interface Shown {
  kind: string;
  title: string;
  id?: string;
  description?: string;
  duration?: number;
  closeButton?: boolean;
  action?: { label: string; onClick: (event: { preventDefault: () => void }) => void };
}

const CLOSING =
  "If you close this, the file stays in the library but is not added here, and adding it later means uploading it again.";
const UNREACHABLE = "We couldn't reach the server. Try again in a moment.";

const checkAgain = () => press("Check again", "Checking the file");

const file = new File(["12345"], "cover.png", { type: "image/png" });
const asset = (status: Asset["status"], patch: Partial<Asset> = {}) =>
  ({ id: "ast_1", host: "storage", status, ...patch }) as Asset;
const UNCONFIRMED = {
  refused: "The file was sent, but could not be confirmed yet.",
  code: "upload_unconfirmed",
  assetId: "ast_1",
} as Refusal;

type Attach = (asset: Asset) => Promise<Refusal | null>;

async function start(calls: Partial<AttachCalls>, attaching: Attach = async () => null) {
  const all = {
    send: vi.fn(calls.send ?? (async () => asset("ready"))),
    confirm: vi.fn(calls.confirm ?? (async () => asset("ready"))),
    remove: vi.fn(calls.remove ?? (async () => null)),
  };
  const attach = vi.fn(attaching);
  await attachUpload(
    file,
    { contentId: "evt_1", done: "Cover updated", failed: "Couldn't update cover", attach },
    all,
  );
  return { ...all, attach };
}

const last = () => shown.at(-1)!;

async function press(label: string, busy: string) {
  const preventDefault = vi.fn();
  const before = shown.length;
  expect(last().action!.label).toBe(label);
  last().action!.onClick({ preventDefault });
  expect(last()).toMatchObject({ kind: "loading", title: busy, id: "toast_1", action: { label } });
  last().action!.onClick({ preventDefault });
  expect(preventDefault).toHaveBeenCalledTimes(2);
  expect(shown).toHaveLength(before + 1);
  await vi.waitFor(() => expect(shown.length).toBe(before + 2));
}

beforeEach(() => {
  shown.length = 0;
  dismiss.mockClear();
});

describe("attachUpload", () => {
  it("attaches a confirmed file and says it is done", async () => {
    const { send, attach } = await start({});
    expect(send.mock.calls).toEqual([[file, { contentId: "evt_1" }]]);
    expect(attach.mock.calls).toEqual([[asset("ready")]]);
    expect(shown).toMatchObject([{ kind: "success", title: "Cover updated" }]);
  });

  it("offers to check an unconfirmed file again, which finishes without a second upload", async () => {
    const { send, confirm, attach } = await start({ send: async () => UNCONFIRMED });
    expect(attach).not.toHaveBeenCalled();
    expect(shown).toMatchObject([
      {
        kind: "info",
        title: "File not confirmed yet",
        description: `The file was sent. Check again to finish. ${CLOSING}`,
        duration: Infinity,
        closeButton: true,
        action: { label: "Check again" },
      },
    ]);

    await checkAgain();
    expect(confirm.mock.calls).toEqual([["ast_1"]]);
    expect(attach.mock.calls).toEqual([[asset("ready")]]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(last()).toMatchObject({ kind: "success", title: "Cover updated", id: "toast_1" });
    expect(last().action).toBeUndefined();
    expect(last().duration).toBeUndefined();
  });

  it.each(["pending", "processing"] as const)("does not attach a %s file", async (status) => {
    const { attach } = await start({ send: async () => asset(status, { host: "cloudflare" }) });
    expect(attach).not.toHaveBeenCalled();
    expect(last()).toMatchObject({ kind: "info", action: { label: "Check again" } });
  });

  it("keeps the offer when the check is not answered", async () => {
    const answers: (Asset | Refusal)[] = [{ refused: "Bad gateway", status: 502 }, asset("ready")];
    const { attach } = await start({
      send: async () => UNCONFIRMED,
      confirm: async () => answers.shift()!,
    });
    await checkAgain();
    expect(last()).toMatchObject({
      kind: "info",
      title: "File not confirmed yet",
      description: `${UNREACHABLE} ${CLOSING}`,
      action: { label: "Check again" },
    });
    await checkAgain();
    expect(attach).toHaveBeenCalledTimes(1);
  });

  it("asks for the file again when the check finds that it did not arrive", async () => {
    const { attach, remove } = await start({
      send: async () => UNCONFIRMED,
      confirm: async () => asset("pending"),
    });
    await checkAgain();
    expect(remove.mock.calls).toEqual([["ast_1"]]);
    expect(attach).not.toHaveBeenCalled();
    expect(last()).toMatchObject({
      kind: "error",
      title: "Couldn't update cover",
      description: "The file did not arrive. Upload it again.",
    });
    expect(last().action).toBeUndefined();
  });

  it("ends the offer when the file is gone from the library", async () => {
    await start({
      send: async () => UNCONFIRMED,
      confirm: async () => ({ refused: "Asset not found", status: 404 }),
    });
    await checkAgain();
    expect(last()).toMatchObject({
      kind: "error",
      description: "This file is no longer in the library.",
    });
  });

  it("says why the file could not be sent, processed or attached", async () => {
    await start({ send: async () => ({ refused: "The file is too large" }) });
    expect(last()).toMatchObject({ kind: "error", description: "The file is too large" });

    await start({ send: async () => asset("failed", { failureReason: "Not an image" }) });
    expect(last()).toMatchObject({ kind: "error", description: "Not an image" });

    await start({}, async () => ({ refused: "This event is canceled", status: 409 }));
    expect(last()).toMatchObject({
      kind: "error",
      title: "Couldn't update cover",
      description: "This event is canceled",
    });

    await start({ send: async () => Promise.reject(new TypeError("Failed to fetch")) });
    expect(last()).toMatchObject({
      kind: "error",
      description: "We couldn't reach the server. Try again in a moment.",
    });
  });

  it.each([
    ["a server error", async () => ({ refused: "Bad gateway", status: 502 })],
    ["no answer", async () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("tries the attach again after %s, without a second upload or check", async (_, lose) => {
    const answers: (() => Promise<Refusal | null>)[] = [lose, lose, async () => null];
    const { send, confirm, attach } = await start({ send: async () => UNCONFIRMED }, () =>
      answers.shift()!(),
    );
    await checkAgain();
    for (const left of [2, 1]) {
      expect(answers).toHaveLength(left);
      expect(last()).toMatchObject({
        kind: "info",
        title: "Couldn't update cover",
        description: `${UNREACHABLE} ${CLOSING}`,
        duration: Infinity,
        closeButton: true,
      });
      await press("Try again", "Trying again");
    }
    expect(last()).toMatchObject({ kind: "success", title: "Cover updated", id: "toast_1" });
    expect(attach.mock.calls).toEqual([[asset("ready")], [asset("ready")], [asset("ready")]]);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("lets the redirect of a signed-out author through", async () => {
    await expect(start({ send: async () => redirect("/login") })).rejects.toThrow("NEXT_REDIRECT");
    expect(shown).toEqual([]);
    expect(dismiss).not.toHaveBeenCalled();
  });

  it("closes the notice of a check that ends in the sign-in page", async () => {
    const lost: unknown[] = [];
    const listeners = process.listeners("unhandledRejection");
    process.removeAllListeners("unhandledRejection");
    process.on("unhandledRejection", (err) => lost.push(err));
    await start({ send: async () => UNCONFIRMED, confirm: async () => redirect("/login") });
    last().action!.onClick({ preventDefault: () => {} });
    await vi.waitFor(() => expect(dismiss.mock.calls).toEqual([["toast_1"]]));
    await vi.waitFor(() => expect(lost).toMatchObject([{ message: "NEXT_REDIRECT" }]));
    process.removeAllListeners("unhandledRejection");
    listeners.forEach((listener) => process.on("unhandledRejection", listener));
    expect(last()).toMatchObject({ kind: "loading" });
  });

  it("gives every notice of one field the same place", async () => {
    const attachment = {
      contentId: "evt_1",
      toastId: "cover-evt_1",
      done: "Cover updated",
      failed: "Couldn't update cover",
      attach: async () => null,
    };
    const calls = { confirm: async () => asset("ready"), remove: async () => null };
    await attachUpload(file, attachment, { ...calls, send: async () => UNCONFIRMED });
    await attachUpload(file, attachment, { ...calls, send: async () => asset("ready") });
    expect(shown.map(({ kind, id }) => [kind, id])).toEqual([
      ["info", "cover-evt_1"],
      ["success", "cover-evt_1"],
    ]);
  });
});
