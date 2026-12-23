import { redirect } from "next/navigation";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Asset } from "@/lib/api/types";

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { createLibrarySession, type LibraryCalls } from "./library-session";

const UNCONFIRMED = "The file was sent, but could not be confirmed yet.";
const PROCESSING = "The video is in the library and still processing.";

const row = (patch: Partial<Asset> = {}) =>
  ({
    id: "ast_1",
    filename: "clip.mp4",
    status: "pending",
    host: "cloudflare",
    url: null,
    failureReason: null,
    processingPercent: null,
    updatedAt: "2026-01-01",
    ...patch,
  }) as Asset;
const page = (...rows: Asset[]) => ({ rows, total: rows.length, page: 1, pageSize: 24 });
const params = { page: 1, pageSize: 24 };
const file = { name: "clip.mp4" } as File;
const down = { refused: "Bad gateway", status: 502 };
const gaveUp = (code: "upload_unconfirmed" | "upload_processing") => async () => ({
  refused: code === "upload_unconfirmed" ? UNCONFIRMED : PROCESSING,
  code,
  assetId: "ast_1",
});

function open(calls: Partial<LibraryCalls> = {}, rows: Asset[] = []) {
  const all = {
    send: vi.fn(calls.send ?? (async () => row())),
    wait: vi.fn(calls.wait ?? gaveUp("upload_unconfirmed")),
    list: vi.fn(calls.list ?? (async () => page())),
    read: vi.fn(calls.read ?? (async () => row())),
  };
  const session = createLibrarySession(all, { rows, total: rows.length, params });
  const close = session.subscribe(() => undefined);
  return { ...all, session, close, tray: () => session.state().uploads };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("an upload in the tray", () => {
  it("is sent, then confirmed, then processed, then done and gone", async () => {
    const seen: unknown[] = [];
    const { session, tray } = open({
      send: async (_, { onProgress, onSent }) => {
        onProgress(0.5);
        seen.push(tray()[0]!.status, tray()[0]!.progress);
        onSent();
        seen.push(tray()[0]!.status);
        return row();
      },
      wait: async (_, { onStage }) => {
        seen.push(tray()[0]!.status);
        onStage("processing", 40);
        seen.push(tray()[0]!.status, tray()[0]!.percent);
        return row({ status: "ready" });
      },
    });

    await session.send(file, undefined);

    expect(seen).toEqual(["uploading", 0.5, "confirming", "confirming", "processing", 40]);
    expect(tray()).toMatchObject([{ status: "done", reason: null }]);
    expect(toast.success.mock.calls).toEqual([["Uploaded", { description: "clip.mp4" }]]);
    await vi.advanceTimersByTimeAsync(2500);
    expect(tray()).toEqual([]);
  });

  it("says why it failed", async () => {
    const { session, tray } = open({ send: async () => ({ refused: "Too large" }) });
    await session.send(file, undefined);
    expect(tray()).toMatchObject([{ status: "error", reason: "Too large" }]);
    expect(toast.error.mock.calls).toEqual([["Upload failed", { description: "Too large" }]]);

    const lost = open({ send: async () => Promise.reject(new TypeError("Failed to fetch")) });
    await lost.session.send(file, undefined);
    expect(lost.tray()).toMatchObject([
      { status: "error", reason: "We couldn't reach the server. Try again in a moment." },
    ]);
  });

  it("says nothing when the view was left, and lets a login redirect through", async () => {
    const left = AbortSignal.abort();
    const { session } = open({ wait: async () => Promise.reject(new Error("left")) });
    await session.send(file, left);
    expect(toast.error).not.toHaveBeenCalled();

    const signedOut = open({ wait: async () => redirect("/login") });
    await expect(signedOut.session.send(file, undefined)).rejects.toThrow("NEXT_REDIRECT");
  });
});

describe("an upload whose wait gave up", () => {
  it("is remembered as sent and is not an error", async () => {
    const { session, tray } = open();
    await session.send(file, undefined);

    expect(session.state().sent.has("ast_1")).toBe(true);
    expect(tray()).toMatchObject([{ status: "later", reason: UNCONFIRMED }]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("is followed by its id when the shown page does not have it, until it is settled", async () => {
    const answers = [down, row({ status: "processing" }), row({ status: "ready" })];
    const { session, tray, list, read } = open({ read: async () => answers.shift()! });
    await session.send(file, undefined);

    await vi.advanceTimersByTimeAsync(5000);
    expect(tray()).toMatchObject([{ status: "later", reason: UNCONFIRMED }]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(tray()).toMatchObject([{ status: "later", reason: PROCESSING }]);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(tray()).toMatchObject([{ status: "done", reason: null }]);
    expect(toast.success.mock.calls).toEqual([["Uploaded", { description: "clip.mp4" }]]);
    expect(read.mock.calls).toEqual([
      ["ast_1", "pending"],
      ["ast_1", "pending"],
      ["ast_1", "processing"],
    ]);

    await vi.advanceTimersByTimeAsync(2500);
    expect(tray()).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(list).toHaveBeenCalledTimes(3);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("is not asked for again when the shown page has it", async () => {
    const pages = [page(row()), page(row({ status: "ready" }))];
    const { session, tray, read } = open({ list: async () => pages.shift()! });
    await session.send(file, undefined);

    await vi.advanceTimersByTimeAsync(5000);
    expect(session.state().rows).toEqual([row()]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(tray()).toMatchObject([{ status: "done" }]);
    await vi.advanceTimersByTimeAsync(2500);
    expect(tray()).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });

  it("shows the reason when it fails, and ends", async () => {
    const { session, tray, list } = open({
      read: async () => row({ status: "failed", failureReason: "Too long" }),
    });
    await session.send(file, undefined);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(tray()).toMatchObject([{ status: "error", reason: "Too long" }]);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it.each([
    [403, "You no longer have access to this file."],
    [404, "This file is no longer in the library."],
  ])("ends on a %i", async (status, reason) => {
    const { session, tray, list } = open({ read: async () => ({ refused: "x", status }) });
    await session.send(file, undefined);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(tray()).toMatchObject([{ status: "error", reason }]);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("moves with the answer of Check again and with the page the server renders", async () => {
    const checked = open();
    await checked.session.send(file, undefined);
    checked.session.replace(row({ status: "processing" }));
    expect(checked.tray()).toMatchObject([{ status: "later", reason: PROCESSING }]);

    const rendered = open();
    await rendered.session.send(file, undefined);
    rendered.session.show({ rows: [row({ status: "ready" })], total: 1, params });
    expect(rendered.tray()).toMatchObject([{ status: "done" }]);
  });

  it("goes from the tray and is no longer followed when its file is deleted", async () => {
    const { session, tray, list } = open();
    await session.send(file, undefined);
    session.forget("ast_1");
    expect(tray()).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(list).not.toHaveBeenCalled();
  });
});

describe("the library", () => {
  const encoding = row({ status: "processing" });

  it("reads its page again while a row is processing, and stops when none is", async () => {
    const pages = [
      page(encoding),
      page(row({ status: "ready" }), row({ id: "ast_2", status: "ready" })),
    ];
    const { session, list, read } = open({ list: async () => pages.shift()! }, [encoding]);

    await vi.advanceTimersByTimeAsync(5000);
    expect(list.mock.calls).toEqual([[params]]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(session.state().rows).toHaveLength(2);
    expect(session.state().total).toBe(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(list).toHaveBeenCalledTimes(2);
    expect(read).not.toHaveBeenCalled();
  });

  it("asks nothing when nothing is awaited", async () => {
    const { list } = open({}, [row({ status: "ready" }), row({ id: "ast_2" })]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(list).not.toHaveBeenCalled();
  });

  it("keeps its rows through answers that are lost", async () => {
    const answers = [
      async () => down,
      async () => Promise.reject(new TypeError("Failed to fetch")),
      async () => page(row({ status: "ready" })),
    ];
    const { session, list } = open({ list: () => answers.shift()!() }, [encoding]);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(session.state().rows).toEqual([encoding]);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(list).toHaveBeenCalledTimes(3);
    expect(session.state().rows[0]!.status).toBe("ready");
  });

  it("drops an answer for a page that is no longer shown", async () => {
    let answer = (_: ReturnType<typeof page>) => {};
    const { session } = open({ list: () => new Promise((resolve) => (answer = resolve)) }, [
      encoding,
    ]);
    await vi.advanceTimersByTimeAsync(5000);
    const shown = [row({ id: "ast_9", status: "processing" })];
    session.show({ rows: shown, total: 1, params: { ...params, page: 2 } });
    answer(page(row({ status: "ready" })));
    await vi.advanceTimersByTimeAsync(0);
    expect(session.state().rows).toEqual(shown);
  });

  it("stops when the view is left and goes on when it is back", async () => {
    const { session, close, list } = open({ list: async () => page(encoding) }, [encoding]);
    close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(list).not.toHaveBeenCalled();
    session.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(5000);
    expect(list).toHaveBeenCalledTimes(1);
  });
});
