import { redirect } from "next/navigation";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Asset, UploadTicket } from "@/lib/api/types";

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
const ticket = (protocol: UploadTicket["protocol"] = "tus") =>
  ({ asset: row(), protocol }) as UploadTicket;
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
  const session = createLibrarySession(all);
  session.show({ rows, total: rows.length, params });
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

    await session.send(file);

    expect(seen).toEqual(["uploading", 0.5, "confirming", "confirming", "processing", 40]);
    expect(tray()).toMatchObject([{ status: "done", reason: null }]);
    expect(toast.success.mock.calls).toEqual([["Uploaded", { description: "clip.mp4" }]]);
    await vi.advanceTimersByTimeAsync(2500);
    expect(tray()).toEqual([]);
  });

  it("says why it failed", async () => {
    const { session, tray } = open({ send: async () => ({ refused: "Too large" }) });
    await session.send(file);
    expect(tray()).toMatchObject([{ status: "error", reason: "Too large" }]);
    expect(toast.error.mock.calls).toEqual([["Upload failed", { description: "Too large" }]]);

    const lost = open({ send: async () => Promise.reject(new TypeError("Failed to fetch")) });
    await lost.session.send(file);
    expect(lost.tray()).toMatchObject([
      { status: "error", reason: "We couldn't reach the server. Try again in a moment." },
    ]);
  });

  it("lets a login redirect through", async () => {
    const signedOut = open({ wait: async () => redirect("/login") });
    await expect(signedOut.session.send(file)).rejects.toThrow("NEXT_REDIRECT");
  });

  it.each([
    ["put", false],
    ["tus", true],
    ["chunked-put", true],
  ] as const)(
    "knows whether a %s upload goes on after a lost connection",
    async (protocol, resumes) => {
      const seen: unknown[] = [];
      const { session, tray } = open({
        send: async (_, { onTicket }) => {
          seen.push(...tray());
          onTicket(ticket(protocol));
          seen.push(...tray());
          return row();
        },
      });
      await session.send(file);
      expect(seen).toMatchObject([
        { assetId: null, resumes: false },
        { assetId: "ast_1", resumes, status: "uploading" },
      ]);
    },
  );

  it("goes from the tray when its file is deleted during the send, and the send stops", async () => {
    let signal!: AbortSignal;
    const { session, tray, wait } = open({
      send: (_, options) => {
        signal = options.signal;
        options.onTicket(ticket());
        return new Promise((_resolve, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason)),
        );
      },
    });
    const other = session.send({ name: "other.mp4" } as File);
    session.forget("ast_2");
    expect(tray()).toHaveLength(1);
    expect(signal.aborted).toBe(false);

    session.forget("ast_1");
    expect(tray()).toEqual([]);
    expect(signal.aborted).toBe(true);
    await other;
    expect(wait).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("ends the wait, and says nothing, when its file is deleted during the wait", async () => {
    let isStopped = false;
    const { session, tray } = open({
      send: async (_, { onTicket, onSent }) => {
        onTicket(ticket());
        onSent();
        return row();
      },
      wait: async (_, { signal }) => {
        session.forget("ast_1");
        isStopped = signal.aborted;
        return { refused: "This file is no longer in the library.", status: 404 };
      },
    });
    await session.send(file);
    expect(isStopped).toBe(true);
    expect(tray()).toEqual([]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("stops the send and says nothing when its row is dismissed while it is sending", async () => {
    let signal!: AbortSignal;
    const { session, tray, wait } = open({
      send: (_, options) => {
        signal = options.signal;
        options.onTicket(ticket());
        return new Promise((_resolve, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason)),
        );
      },
    });
    const sending = session.send(file);

    session.dismiss(tray()[0]!.id);

    expect(tray()).toEqual([]);
    expect(signal.aborted).toBe(true);
    await sending;
    expect(wait).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("ends the wait and says nothing when its row is dismissed while it is processing", async () => {
    let signal!: AbortSignal;
    const { session, tray } = open({
      send: async (_, { onTicket, onSent }) => {
        onTicket(ticket());
        onSent();
        return row();
      },
      wait: (_, options) => {
        signal = options.signal;
        options.onStage("processing", 40);
        return new Promise((resolve) =>
          signal.addEventListener("abort", () => resolve(row({ status: "ready" }))),
        );
      },
    });
    const sending = session.send(file);
    await vi.advanceTimersByTimeAsync(0);
    expect(tray()).toMatchObject([{ status: "processing" }]);

    session.dismiss(tray()[0]!.id);
    await sending;

    expect(signal.aborted).toBe(true);
    expect(tray()).toEqual([]);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("stops every upload and empties the tray when the session is closed", async () => {
    const signals: AbortSignal[] = [];
    const { session, tray } = open({
      send: (_, { signal }) => {
        signals.push(signal);
        return new Promise((_resolve, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason)),
        );
      },
    });
    const sends = [session.send(file), session.send(file)];
    session.close();
    await Promise.all(sends);
    expect(signals.map((signal) => signal.aborted)).toEqual([true, true]);
    expect(tray()).toEqual([]);
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe("closing the session", () => {
  it("waits until each file that is still sending has been stopped, and for no other", async () => {
    let removed = () => {};
    const { session, tray } = open({
      send: (sent, { onSent, signal }) => {
        if (sent.name === "sent.mp4") {
          onSent();
          return new Promise(() => {});
        }
        return new Promise((_resolve, reject) =>
          signal.addEventListener("abort", () => {
            removed = () => reject(signal.reason);
          }),
        );
      },
    });
    void session.send({ name: "sent.mp4" } as File);
    void session.send(file);
    let isClosed = false;
    const closed = session.close().then(() => (isClosed = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(tray()).toEqual([]);
    expect(isClosed).toBe(false);
    removed();
    await closed;
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe("an upload whose wait gave up", () => {
  it("is remembered as sent and is not an error", async () => {
    const { session, tray } = open();
    await session.send(file);

    expect(session.state().sent.has("ast_1")).toBe(true);
    expect(tray()).toMatchObject([{ status: "later", reason: UNCONFIRMED }]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("is followed by its id when the shown page does not have it, until it is settled", async () => {
    const answers = [down, row({ status: "processing" }), row({ status: "ready" })];
    const { session, tray, list, read } = open({ read: async () => answers.shift()! });
    await session.send(file);

    await vi.advanceTimersByTimeAsync(5000);
    expect(tray()).toMatchObject([{ status: "later", reason: UNCONFIRMED }]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(tray()).toMatchObject([{ status: "later", reason: PROCESSING }]);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(tray()).toMatchObject([{ status: "done", reason: null }]);
    expect(toast.success.mock.calls).toEqual([["Uploaded", { description: "clip.mp4" }]]);
    expect(read.mock.calls).toEqual([["ast_1"], ["ast_1"], ["ast_1"]]);

    await vi.advanceTimersByTimeAsync(2500);
    expect(tray()).toEqual([]);
    const asked = list.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(list).toHaveBeenCalledTimes(asked);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("is not asked for again when the shown page has it", async () => {
    const pages = [page(row()), page(row()), page(row({ status: "ready" }))];
    const { session, tray, read } = open({ list: async () => pages.shift()! });
    await session.send(file);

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
    await session.send(file);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(tray()).toMatchObject([{ status: "error", reason: "Too long" }]);
    const asked = list.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(list).toHaveBeenCalledTimes(asked);
  });

  it.each([
    [403, "You no longer have access to this file."],
    [404, "This file is no longer in the library."],
  ])("ends on a %i", async (status, reason) => {
    const { session, tray, list, read } = open({ read: async () => ({ refused: "x", status }) });
    await session.send(file);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(tray()).toMatchObject([{ status: "error", reason }]);
    const asked = list.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(list).toHaveBeenCalledTimes(asked);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("moves with the answer of Check again and with the page the server renders", async () => {
    const checked = open();
    await checked.session.send(file);
    checked.session.replace(row({ status: "processing" }));
    expect(checked.tray()).toMatchObject([{ status: "later", reason: PROCESSING }]);

    const rendered = open();
    await rendered.session.send(file);
    rendered.session.show({ rows: [row({ status: "ready" })], total: 1, params });
    expect(rendered.tray()).toMatchObject([{ status: "done" }]);
  });

  it("is no longer asked for while it is pending once its row is dismissed", async () => {
    const { session, tray, list, read } = open();
    await session.send(file);
    await vi.advanceTimersByTimeAsync(5000);
    expect(read).toHaveBeenCalledTimes(1);

    const asked = list.mock.calls.length;
    session.dismiss(tray()[0]!.id);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(list).toHaveBeenCalledTimes(asked);
    expect(read).toHaveBeenCalledTimes(1);
    expect(session.state().sent.has("ast_1")).toBe(true);
  });

  it("is still followed when its row is dismissed while it is processing", async () => {
    const answers = [row({ status: "processing" }), row({ status: "ready" })];
    const { session, tray, read } = open({
      wait: gaveUp("upload_processing"),
      read: async () => answers.shift()!,
    });
    await session.send(file);
    session.dismiss(tray()[0]!.id);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("is asked for until 15 minutes after its bytes were sent, and Check again takes it up", async () => {
    const { session, tray, read } = open({
      send: async (_, { onSent }) => {
        await new Promise((resolve) => setTimeout(resolve, 60 * 60_000));
        onSent();
        return row();
      },
      wait: async () => {
        await new Promise((resolve) => setTimeout(resolve, 5 * 60_000));
        return gaveUp("upload_unconfirmed")();
      },
    });
    const sent = session.send(file);
    await vi.advanceTimersByTimeAsync(65 * 60_000);
    await sent;

    await vi.advanceTimersByTimeAsync(9 * 60_000);
    const before = read.mock.calls.length;
    expect(before).toBeGreaterThan(30);
    await vi.advanceTimersByTimeAsync(60_000);
    const asked = read.mock.calls.length;
    expect(asked).toBeGreaterThan(before);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(read).toHaveBeenCalledTimes(asked);
    expect(tray()).toMatchObject([{ status: "later", reason: UNCONFIRMED }]);

    session.replace(row({ status: "processing" }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(read).toHaveBeenCalledTimes(asked + 1);
  });

  it("ends when nothing answers either", async () => {
    const { session, read } = open({ list: async () => down, read: async () => down });
    await session.send(file);
    await vi.advanceTimersByTimeAsync(16 * 60_000);
    const asked = read.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(read).toHaveBeenCalledTimes(asked);
  });

  it("goes from the tray and is no longer followed when its file is deleted", async () => {
    const { session, tray, list } = open();
    await session.send(file);
    session.forget("ast_1");
    expect(tray()).toEqual([]);
    await vi.advanceTimersByTimeAsync(0);
    const asked = list.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(list).toHaveBeenCalledTimes(asked);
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

  it("asks for the page that is shown, not for the one before", async () => {
    const { session, list } = open({ list: async () => page(encoding) }, [encoding]);
    const second = { ...params, page: 2 };
    session.show({ rows: [encoding], total: 1, params: second });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(list.mock.calls).toEqual([[second], [second]]);
  });

  it("keeps the links of the ready rows it shows, so that a preview plays on", async () => {
    const ready = row({ id: "ast_2", status: "ready", url: "https://play.test/first" });
    const again = { ...ready, url: "https://play.test/second" };
    const changed = { ...again, updatedAt: "2026-01-02" };
    const pages = [page(encoding, again), page(encoding, changed)];
    const { session } = open({ list: async () => pages.shift()! }, [encoding, ready]);
    const link = () => session.state().rows[1]!.url;

    await vi.advanceTimersByTimeAsync(5000);
    expect(link()).toBe("https://play.test/first");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(link()).toBe("https://play.test/second");
  });

  it("follows its uploads when the library is left, and shows fresh rows on the return", async () => {
    const ready = row({ id: "ast_2", status: "ready", url: "https://play.test/first" });
    const { session, tray, list, read } = open(
      { read: async () => row({ status: "processing" }), list: async () => down },
      [encoding, ready],
    );
    await session.send(file);
    session.hide();
    list.mockClear();
    expect(session.state()).toMatchObject({ isShown: false, rows: [], total: 0 });

    await vi.advanceTimersByTimeAsync(5000);
    expect(list).not.toHaveBeenCalled();
    expect(read.mock.calls).toEqual([["ast_1"]]);
    expect(tray()).toMatchObject([{ status: "later", reason: PROCESSING }]);

    const fresh = { ...ready, url: "https://play.test/second" };
    session.show({ rows: [fresh], total: 1, params });
    expect(session.state()).toMatchObject({ isShown: true, rows: [fresh], total: 1 });
    expect(tray()).toHaveLength(1);
  });

  it.each([
    ["finishes", async () => row({ status: "ready" })],
    ["fails", async () => ({ refused: "Not a video" })],
  ])("reads its page again when an upload %s", async (_, wait) => {
    const after = row({ status: "ready" });
    const { session, list } = open({ wait, list: async () => page(after) });
    await session.send(file);
    await vi.advanceTimersByTimeAsync(0);
    expect(list.mock.calls).toEqual([[params]]);
    expect(session.state()).toMatchObject({ rows: [after], total: 1 });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("reads its page again as soon as a sent video is processing", async () => {
    const { session, list } = open({
      list: async () => page(encoding),
      wait: (_, { onStage }) => {
        onStage("processing", 10);
        onStage("processing", 20);
        return new Promise(() => {});
      },
    });
    void session.send(file);
    await vi.advanceTimersByTimeAsync(0);
    expect(list).toHaveBeenCalledTimes(1);
    expect(session.state().rows).toEqual([encoding]);
  });

  it("reads its page again on a return with old rows, after a change it was not shown for", async () => {
    const old = [row()];
    const after = row({ status: "ready" });
    const { session, list } = open({ wait: async () => after, list: async () => page(after) }, old);
    session.hide();
    await session.send(file);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(list).not.toHaveBeenCalled();

    session.show({ rows: old, total: 1, params });
    await vi.advanceTimersByTimeAsync(0);
    expect(list.mock.calls).toEqual([[params]]);
    expect(session.state().rows).toEqual([after]);
  });

  it("asks nothing on a return when no upload changed anything", async () => {
    const ready = [row({ status: "ready" })];
    const { session, list } = open({}, ready);
    session.hide();
    session.show({ rows: ready, total: 1, params });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(list).not.toHaveBeenCalled();
  });

  it("drops an answer that is older than the one it shows", async () => {
    const answers: ((value: ReturnType<typeof page>) => void)[] = [];
    const after = row({ status: "ready" });
    const { session } = open({
      list: () => new Promise((resolve) => answers.push(resolve)),
      wait: async (_, { onStage }) => {
        onStage("processing", null);
        return after;
      },
    });
    await session.send(file);
    answers[1]!(page(after));
    await vi.advanceTimersByTimeAsync(0);
    answers[0]!(page(encoding));
    await vi.advanceTimersByTimeAsync(0);
    expect(session.state().rows).toEqual([after]);
  });

  it("does not bring back rows whose answer comes after the library was left", async () => {
    let answer = (_: ReturnType<typeof page>) => {};
    const { session } = open({ list: () => new Promise((resolve) => (answer = resolve)) }, [
      encoding,
    ]);
    await session.send(file);
    await vi.advanceTimersByTimeAsync(5000);
    session.hide();
    answer(page(encoding));
    await vi.advanceTimersByTimeAsync(0);
    expect(session.state()).toMatchObject({ isShown: false, rows: [] });
  });

  it("stops when nothing shows it and goes on when something does", async () => {
    const { session, close, list } = open({ list: async () => page(encoding) }, [encoding]);
    close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(list).not.toHaveBeenCalled();
    session.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(5000);
    expect(list).toHaveBeenCalledTimes(1);
  });
});
