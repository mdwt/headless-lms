import { redirect } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Refusal } from "@/lib/api/refusal";
import type { Asset } from "@/lib/api/types";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { attachUpload, type AttachCalls, type Attachment } from "./attach-upload";
import { createLibrarySession, type LibraryCalls } from "./library-session";

const UNREACHABLE = "We couldn't reach the server. Try again in a moment.";

const file = new File(["12345"], "cover.png", { type: "image/png" });
const asset = (status: Asset["status"], patch: Partial<Asset> = {}) =>
  ({ id: "ast_1", host: "storage", status, ...patch }) as Asset;
const UNCONFIRMED = {
  refused: "The file was sent, but could not be confirmed yet.",
  code: "upload_unconfirmed",
  assetId: "ast_1",
} as Refusal;

type Attach = (asset: Asset) => Promise<Refusal | null>;

const open = () => createLibrarySession({} as LibraryCalls);

async function start(
  calls: Partial<AttachCalls>,
  attaching: Attach = async () => null,
  { session = open(), field }: { session?: ReturnType<typeof open>; field?: string } = {},
) {
  const all = {
    send: vi.fn(calls.send ?? (async () => asset("ready"))),
    confirm: vi.fn(calls.confirm ?? (async () => asset("ready"))),
    remove: vi.fn(calls.remove ?? (async () => null)),
  };
  const attach = vi.fn(attaching);
  const attachment: Attachment = {
    contentId: "evt_1",
    field,
    aim: "set as the event's cover",
    done: "Cover updated",
    failed: "Couldn't update cover",
    attach,
  };
  await attachUpload(file, attachment, {
    ...all,
    offer: session.offer,
    withdraw: session.withdraw,
  });
  const offers = () => session.state().offers;
  return { ...all, attach, session, offers };
}

type Started = Awaited<ReturnType<typeof start>>;

async function press({ offers }: Started, label: string, busy: string) {
  const [waiting] = offers();
  expect(waiting).toMatchObject({ label, isBusy: false });
  waiting!.press();
  expect(offers()).toMatchObject([{ id: waiting!.id, label, text: busy, isBusy: true }]);
  await vi.waitFor(() => expect(offers()[0]?.isBusy ?? false).toBe(false));
}
const checkAgain = (started: Started) => press(started, "Check again", "Checking the file");

beforeEach(() => {
  vi.clearAllMocks();
});

const NOT_THERE = "The file was sent but is not set as the event's cover yet.";
const failures = () =>
  toast.error.mock.calls.map(([title, { description }]) => [title, description]);

describe("attachUpload", () => {
  it("attaches a confirmed file and says it is done", async () => {
    const { send, attach, offers } = await start({});
    expect(send.mock.calls).toEqual([[file, { contentId: "evt_1" }]]);
    expect(attach.mock.calls).toEqual([[asset("ready")]]);
    expect(toast.success.mock.calls.map(([title]) => title)).toEqual(["Cover updated"]);
    expect(offers()).toEqual([]);
  });

  it("offers to check an unconfirmed file again, which finishes without a second upload", async () => {
    const started = await start({ send: async () => UNCONFIRMED });
    const { send, confirm, attach, offers } = started;
    expect(attach).not.toHaveBeenCalled();
    expect(offers()).toMatchObject([
      {
        name: "cover.png",
        text: NOT_THERE,
        closing:
          "stays in the library but is not set as the event's cover. Finishing it later means uploading it again.",
        label: "Check again",
        isBusy: false,
      },
    ]);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();

    await checkAgain(started);
    expect(confirm.mock.calls).toEqual([["ast_1"]]);
    expect(attach.mock.calls).toEqual([[asset("ready")]]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(toast.success.mock.calls.map(([title]) => title)).toEqual(["Cover updated"]);
    expect(offers()).toEqual([]);
  });

  it.each(["pending", "processing"] as const)("does not attach a %s file", async (status) => {
    const { attach, offers } = await start({
      send: async () => asset(status, { host: "cloudflare" }),
    });
    expect(attach).not.toHaveBeenCalled();
    expect(offers()).toMatchObject([{ text: NOT_THERE, label: "Check again" }]);
  });

  it("keeps the offer when the check is not answered", async () => {
    const answers: (Asset | Refusal)[] = [{ refused: "Bad gateway", status: 502 }, asset("ready")];
    const started = await start({
      send: async () => UNCONFIRMED,
      confirm: async () => answers.shift()!,
    });
    const { id } = started.offers()[0]!;
    await checkAgain(started);
    expect(started.offers()).toMatchObject([
      { id, text: `${UNREACHABLE} The file is not set as the event's cover yet.` },
    ]);
    await checkAgain(started);
    expect(started.attach).toHaveBeenCalledTimes(1);
  });

  it("asks for the file again when the check finds that it did not arrive", async () => {
    const started = await start({
      send: async () => UNCONFIRMED,
      confirm: async () => asset("pending"),
    });
    await checkAgain(started);
    expect(started.remove.mock.calls).toEqual([["ast_1"]]);
    expect(started.attach).not.toHaveBeenCalled();
    expect(failures()).toEqual([
      ["Couldn't update cover", "The file did not arrive. Upload it again."],
    ]);
    expect(started.offers()).toEqual([]);
  });

  it("ends the offer when the file is gone from the library", async () => {
    const started = await start({
      send: async () => UNCONFIRMED,
      confirm: async () => ({ refused: "Asset not found", status: 404 }),
    });
    await checkAgain(started);
    expect(failures()).toEqual([
      ["Couldn't update cover", "This file is no longer in the library."],
    ]);
    expect(started.offers()).toEqual([]);
  });

  it.each([
    ["sent", { send: async () => ({ refused: "Too large" }) }, undefined, "Too large"],
    [
      "processed",
      { send: async () => asset("failed", { failureReason: "Not an image" }) },
      undefined,
      "Not an image",
    ],
    [
      "attached",
      {},
      async () => ({ refused: "This event is canceled", status: 409 }),
      "This event is canceled",
    ],
    [
      "reached",
      { send: async () => Promise.reject(new TypeError("Failed to fetch")) },
      undefined,
      UNREACHABLE,
    ],
  ])("says why the file could not be %s", async (_, calls, attach, reason) => {
    const { offers } = await start(calls, attach);
    expect(failures()).toEqual([["Couldn't update cover", reason]]);
    expect(offers()).toEqual([]);
  });

  it.each([
    ["a server error", async () => ({ refused: "Bad gateway", status: 502 })],
    ["no answer", async () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("tries the attach again after %s, without a second upload or check", async (_, lose) => {
    const answers: (() => Promise<Refusal | null>)[] = [lose, lose, async () => null];
    const started = await start({ send: async () => UNCONFIRMED }, () => answers.shift()!());
    await checkAgain(started);
    for (const left of [2, 1]) {
      expect(answers).toHaveLength(left);
      expect(started.offers()).toMatchObject([
        {
          text: `${UNREACHABLE} The file may not be set as the event's cover yet.`,
          closing:
            "stays in the library but may not be set as the event's cover. Finishing it later means uploading it again.",
        },
      ]);
      await press(started, "Try again", "Trying again");
    }
    expect(toast.success.mock.calls.map(([title]) => title)).toEqual(["Cover updated"]);
    expect(started.offers()).toEqual([]);
    expect(started.attach).toHaveBeenCalledTimes(3);
    expect(started.confirm).toHaveBeenCalledTimes(1);
    expect(started.send).toHaveBeenCalledTimes(1);
  });

  it("lets the redirect of a signed-out author through", async () => {
    await expect(start({ send: async () => redirect("/login") })).rejects.toThrow("NEXT_REDIRECT");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("gives the offer back when a check ends in the sign-in page", async () => {
    const lost: unknown[] = [];
    const listeners = process.listeners("unhandledRejection");
    process.removeAllListeners("unhandledRejection");
    process.on("unhandledRejection", (err) => lost.push(err));
    const started = await start({
      send: async () => UNCONFIRMED,
      confirm: async () => redirect("/login"),
    });
    await checkAgain(started);
    await vi.waitFor(() => expect(lost).toMatchObject([{ message: "NEXT_REDIRECT" }]));
    process.removeAllListeners("unhandledRejection");
    listeners.forEach((listener) => process.on("unhandledRejection", listener));
    expect(started.offers()).toMatchObject([{ text: NOT_THERE, isBusy: false }]);
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe("the offers of the session", () => {
  const unconfirmed = { send: async () => UNCONFIRMED };

  it("holds one for each file, and one alone for a field", async () => {
    const session = open();
    await start(unconfirmed, undefined, { session });
    await start(unconfirmed, undefined, { session });
    await start(unconfirmed, undefined, { session, field: "cover-evt_1" });
    const before = session.state().offers.map(({ id }) => id);
    expect(before).toHaveLength(3);

    await start(unconfirmed, undefined, { session, field: "cover-evt_1" });
    const after = session.state().offers.map(({ id }) => id);
    expect(after).toHaveLength(3);
    expect(after.slice(0, 2)).toEqual(before.slice(0, 2));
    expect(after[2]).not.toBe(before[2]);
  });

  it("drops a field's offer when another file takes its place, and not when that one fails", async () => {
    const session = open();
    const field = "cover-evt_1";
    await start(unconfirmed, undefined, { session, field });
    await start({ send: async () => ({ refused: "Too large" }) }, undefined, { session, field });
    expect(session.state().offers).toHaveLength(1);
    await start({}, undefined, { session, field });
    expect(session.state().offers).toEqual([]);
  });

  it("opens the tray for a new offer, and leaves it collapsed for an old one", async () => {
    const session = open();
    session.collapseTray(true);
    const started = await start(
      { ...unconfirmed, confirm: async () => ({ refused: "Bad gateway", status: 502 }) },
      undefined,
      { session },
    );
    expect(session.state().isTrayCollapsed).toBe(false);
    session.collapseTray(true);
    await checkAgain(started);
    expect(session.state().isTrayCollapsed).toBe(true);
  });

  it("outlives a sign-out that fails, which stops the uploads", async () => {
    const { session, offers } = await start(unconfirmed);
    await session.close();
    session.reopen();
    expect(offers()).toHaveLength(1);
  });
});

describe("two files chosen for one field", () => {
  const LOST = { refused: "Bad gateway", status: 502 };
  const file = (id: string) => asset("ready", { id });
  const unconfirmed = (id: string) => ({ ...UNCONFIRMED, assetId: id }) as Refusal;
  const updates = () => toast.success.mock.calls.length;

  function later<T>() {
    let answer!: (value: T) => void;
    const promise = new Promise<T>((resolve) => {
      answer = resolve;
    });
    return { promise, answer };
  }

  let turn = 0;
  function cover() {
    const session = open();
    const field = `cover-two-${turn++}`;
    const sent: string[] = [];
    const server = { cover: "none" };
    const attach = async ({ id }: Asset) => {
      sent.push(id);
      server.cover = id;
      return null;
    };
    const choose = (calls: Partial<AttachCalls>, attaching: Attach = attach) =>
      start(calls, attaching, { session, field });
    const waiting = () => session.state().offers.map(({ text, isBusy }) => ({ text, isBusy }));
    return { session, sent, server, attach, choose, waiting };
  }
  const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

  const OLD_ANSWERS = [
    ["is ready", () => file("old")],
    ["is lost", () => LOST],
    ["is refused", () => ({ refused: "Asset not found", status: 404 })],
    ["is not ready yet", () => unconfirmed("old")],
  ] as const;

  describe.each(OLD_ANSWERS)("when the check of the older one %s", (_, answerOld) => {
    it("leaves the newer one attached", async () => {
      const { session, sent, server, choose } = cover();
      const check = later<Asset | Refusal>();
      await choose({ send: async () => unconfirmed("old"), confirm: () => check.promise });
      session.state().offers[0]!.press();
      await choose({ send: async () => file("new") });
      check.answer(answerOld());
      await settled();
      expect(sent).toEqual(["new"]);
      expect(server.cover).toBe("new");
      expect(session.state().offers).toEqual([]);
      expect(updates()).toBe(1);
      expect(toast.error).not.toHaveBeenCalled();
    });

    it("leaves the newer one waiting, which then finishes without a second upload", async () => {
      const { session, sent, choose } = cover();
      const check = later<Asset | Refusal>();
      await choose({ send: async () => unconfirmed("old"), confirm: () => check.promise });
      session.state().offers[0]!.press();
      const newer = await choose({
        send: async () => unconfirmed("new"),
        confirm: async () => file("new"),
      });
      const before = session.state().offers;
      check.answer(answerOld());
      await settled();
      expect(session.state().offers).toEqual(before);
      expect(sent).toEqual([]);
      expect(updates()).toBe(0);
      expect(toast.error).not.toHaveBeenCalled();
      await checkAgain(newer);
      expect(sent).toEqual(["new"]);
      expect(newer.send).toHaveBeenCalledTimes(1);
    });
  });

  it("does not attach the older one when its upload ends last", async () => {
    const { sent, choose } = cover();
    const upload = later<Asset | Refusal>();
    const older = choose({ send: () => upload.promise });
    await choose({ send: async () => file("new") });
    upload.answer(file("old"));
    await older;
    expect(sent).toEqual(["new"]);
    expect(updates()).toBe(1);
  });

  it.each([
    ["done", null],
    ["lost", LOST],
  ])("attaches the newer one once more when an older attach under way is %s", async (_, answer) => {
    const { session, sent, server, attach, choose } = cover();
    const slow = later<Refusal | null>();
    const older = choose({ send: async () => file("old") }, async () => {
      const said = await slow.promise;
      server.cover = "old";
      return said;
    });
    await settled();
    await choose({ send: async () => file("new") }, attach);
    expect(updates()).toBe(1);
    slow.answer(answer);
    await older;
    await settled();
    expect(server.cover).toBe("new");
    expect(sent).toEqual(["new", "new"]);
    expect(updates()).toBe(1);
    expect(session.state().offers).toEqual([]);
  });

  it("offers the newer one again when the attach that puts it back is lost", async () => {
    const { session, choose } = cover();
    const slow = later<Refusal | null>();
    const older = choose({ send: async () => file("old") }, () => slow.promise);
    await settled();
    const answers = [null, LOST, null];
    const newer = await choose({ send: async () => file("new") }, async () => answers.shift()!);
    slow.answer(null);
    await older;
    await settled();
    expect(session.state().offers).toMatchObject([{ label: "Try again", isBusy: false }]);
    await press(newer, "Try again", "Trying again");
    expect(session.state().offers).toEqual([]);
    expect(newer.send).toHaveBeenCalledTimes(1);
  });

  it("keeps the newer one waiting when an older attach under way is done", async () => {
    const { session, waiting, choose } = cover();
    const slow = later<Refusal | null>();
    const older = choose({ send: async () => file("old") }, () => slow.promise);
    await settled();
    await choose({ send: async () => unconfirmed("new") });
    slow.answer(null);
    await older;
    expect(waiting()).toEqual([{ text: NOT_THERE, isBusy: false }]);
    expect(session.state().offers).toHaveLength(1);
    expect(updates()).toBe(0);
  });

  it.each([
    ["done", null, ["new"]],
    ["lost", LOST, ["new"]],
    ["refused", { refused: "Not an image", status: 400 }, ["new", "old"]],
  ])("holds the older one back until the newer attach is %s", async (_, answer, expected) => {
    const { session, sent, attach, choose } = cover();
    await choose({ send: async () => unconfirmed("old"), confirm: async () => file("old") });
    const slow = later<Refusal | null>();
    const newer = choose({ send: async () => file("new") }, async (chosen) => {
      await attach(chosen);
      return slow.promise;
    });
    await settled();
    session.state().offers[0]!.press();
    await settled();
    expect(sent).toEqual(["new"]);
    slow.answer(answer);
    await newer;
    await settled();
    expect(sent).toEqual(expected);
    expect(session.state().offers).toHaveLength(answer === LOST ? 1 : 0);
  });

  it("lets the older one go on when the newer one fails", async () => {
    const { session, sent, choose } = cover();
    const check = later<Asset | Refusal>();
    await choose({ send: async () => unconfirmed("old"), confirm: () => check.promise });
    session.state().offers[0]!.press();
    await choose({ send: async () => ({ refused: "Too large" }) });
    check.answer(file("old"));
    await settled();
    expect(sent).toEqual(["old"]);
    expect(updates()).toBe(1);
    expect(session.state().offers).toEqual([]);
  });

  it("does not touch files that have no field", async () => {
    const session = open();
    const check = later<Asset | Refusal>();
    const older = await start(
      { send: async () => unconfirmed("old"), confirm: () => check.promise },
      undefined,
      { session },
    );
    session.state().offers[0]!.press();
    await start({ send: async () => file("new") }, undefined, { session });
    check.answer(file("old"));
    await settled();
    expect(older.attach).toHaveBeenCalledTimes(1);
    expect(updates()).toBe(2);
  });
});
