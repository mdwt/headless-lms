import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Asset, UploadTicket } from "@/lib/api/types";

const actions = vi.hoisted(() => ({
  requestUploadAction: vi.fn(),
  confirmAssetAction: vi.fn(),
  getAssetAction: vi.fn(),
  deleteAssetAction: vi.fn(),
}));
const upload = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("./actions", () => actions);
vi.mock("@headless-lms/adapter-video-cloudflare/client", () => ({ upload }));

import { createLibrarySession } from "./library-session";
import { backgroundCalls, followedUploads, putToStorage } from "./upload-to-storage";

class Request {
  static last: Request;
  upload: { onprogress?: (e: unknown) => void } = {};
  status = 0;
  onload = () => {};
  onerror = () => {};
  onloadend = () => {};
  open = vi.fn();
  setRequestHeader = vi.fn();
  send = vi.fn();
  abort = vi.fn(() => this.onloadend());
  constructor() {
    Request.last = this;
  }
  answer(status: number) {
    this.status = status;
    this.onload();
    this.onloadend();
  }
}

const file = new File(["12345"], "clip.mp4", { type: "video/mp4" });
const put = (options?: Parameters<typeof putToStorage>[3]) =>
  putToStorage("https://storage.test/put", { "content-type": "video/mp4" }, file, options);

beforeEach(() => {
  vi.stubGlobal("XMLHttpRequest", Request);
  vi.clearAllMocks();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("putToStorage", () => {
  it("sends the file with the ticket's headers and reports its progress", async () => {
    const onProgress = vi.fn();
    const sent = put({ onProgress });
    const request = Request.last;
    expect(request.open.mock.calls).toEqual([["PUT", "https://storage.test/put"]]);
    expect(request.setRequestHeader.mock.calls).toEqual([["content-type", "video/mp4"]]);
    expect(request.send.mock.calls).toEqual([[file]]);
    request.upload.onprogress?.({ lengthComputable: true, loaded: 2, total: 5 });
    expect(onProgress.mock.calls).toEqual([[0.4]]);
    request.answer(200);
    await expect(sent).resolves.toBeUndefined();
  });

  it.each([400, 403, 413, 503])("rejects a %i as refused, with its status", async (status) => {
    const sent = put();
    Request.last.answer(status);
    await expect(sent).rejects.toMatchObject({ code: "upload_refused", status });
  });

  it("rejects a lost connection, or an answer it cannot use, as interrupted", async () => {
    const lost = put();
    Request.last.onerror();
    await expect(lost).rejects.toMatchObject({ code: "upload_interrupted", status: undefined });

    const odd = put();
    Request.last.answer(304);
    await expect(odd).rejects.toMatchObject({ code: "upload_interrupted", status: undefined });
  });

  it("stops when the signal aborts, with the signal's reason", async () => {
    const stop = new AbortController();
    const reason = new Error("deleted");
    const sent = put({ signal: stop.signal });
    stop.abort(reason);
    await expect(sent).rejects.toBe(reason);
    expect(Request.last.abort).toHaveBeenCalledTimes(1);

    const request = Request.last;
    await expect(put({ signal: stop.signal })).rejects.toBe(reason);
    expect(Request.last).toBe(request);
  });
});

const page = () => {
  const session = createLibrarySession({ ...backgroundCalls, list: vi.fn() });
  return { session, ...followedUploads(session) };
};

describe("a file sent from a page", () => {
  it("tells the caller each step of a hosted video", async () => {
    const asset = { id: "ast_1", host: "cloudflare", status: "pending" } as Asset;
    const ticket = { asset, protocol: "tus" } as UploadTicket;
    actions.requestUploadAction.mockResolvedValue(ticket);
    const steps: string[] = [];
    upload.mockImplementation(async (_file, _ticket, options) => options.onProgress(0.5));

    const { session, uploadToLibrary } = page();
    const sent = await uploadToLibrary(file, {
      contentId: "crs_1",
      onTicket: (given) => steps.push(`ticket ${given.asset.id}`),
      onProgress: (fraction) => steps.push(`progress ${fraction}`),
      onSent: () => steps.push(`sent, ${session.state().sentElsewhere} sending`),
    });

    expect(sent).toBe(asset);
    expect(steps).toEqual(["ticket ast_1", "progress 0.5", "sent, 0 sending"]);
    expect(actions.requestUploadAction.mock.calls[0]![0]).toMatchObject({ contentId: "crs_1" });
  });

  const sending = () => {
    const asset = { id: "ast_1", host: "cloudflare", status: "pending" } as Asset;
    actions.requestUploadAction.mockResolvedValue({ asset, protocol: "tus" } as UploadTicket);
    actions.deleteAssetAction.mockResolvedValue(null);
    upload.mockImplementation(
      (_file, _ticket, { signal }: { signal: AbortSignal }) =>
        new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
    );
  };

  it("stops on the caller's own signal, with its reason", async () => {
    sending();
    const block = new AbortController();
    const reason = new Error("block deleted");
    const { session, uploadToLibrary } = page();
    const sent = uploadToLibrary(file, { signal: block.signal });
    await vi.waitFor(() => expect(upload).toHaveBeenCalled());
    expect(session.state().sentElsewhere).toBe(1);
    block.abort(reason);
    await expect(sent).rejects.toBe(reason);
    expect(session.state().sentElsewhere).toBe(0);
  });

  it("leaves nothing on the caller's or the session's signal once it has ended", async () => {
    sending();
    upload.mockResolvedValue(undefined);
    const added = vi.spyOn(AbortSignal.prototype, "addEventListener");
    const removed = vi.spyOn(AbortSignal.prototype, "removeEventListener");
    await page().uploadToLibrary(file, { signal: new AbortController().signal });
    const targets = new Set(added.mock.contexts);
    expect(targets.size).toBe(2);
    expect(new Set(removed.mock.contexts)).toEqual(targets);
    added.mockRestore();
    removed.mockRestore();
  });

  it("is stopped and answered in a browser without withResolvers and AbortSignal.any", async () => {
    sending();
    const { withResolvers } = Promise;
    const { any } = AbortSignal;
    Object.assign(Promise, { withResolvers: undefined });
    Object.assign(AbortSignal, { any: undefined });
    try {
      const { session, uploadToLibrary } = page();
      const sent = uploadToLibrary(file);
      await vi.waitFor(() => expect(upload).toHaveBeenCalled());
      await session.close();
      session.reopen();
      await expect(sent).resolves.toHaveProperty("refused");
    } finally {
      Object.assign(Promise, { withResolvers });
      Object.assign(AbortSignal, { any });
    }
  });

  it.each(["uploadToLibrary", "uploadAndAttach"] as const)(
    "is known to the session through %s, and its asset is removed when the session closes",
    async (name) => {
      sending();
      const { session, ...uploads } = page();
      const settled = vi.fn();
      const attach = vi.fn();
      const attachment = {
        contentId: "evt_1",
        aim: "added",
        done: "Added",
        failed: "Not added",
        attach,
      };
      const sent =
        name === "uploadToLibrary"
          ? uploads.uploadToLibrary(file)
          : uploads.uploadAndAttach(file, attachment);
      void sent.then(settled, settled);
      await vi.waitFor(() => expect(upload).toHaveBeenCalled());
      expect(session.state()).toMatchObject({ sentElsewhere: 1, uploads: [] });

      await session.close();
      expect(actions.deleteAssetAction.mock.calls).toEqual([["ast_1"]]);
      expect(session.state().sentElsewhere).toBe(0);
      expect(settled).not.toHaveBeenCalled();
      expect(attach).not.toHaveBeenCalled();

      session.reopen();
      await sent;
      expect(attach).not.toHaveBeenCalled();
      const refused = "The upload was stopped. Upload the file again.";
      if (name === "uploadToLibrary") expect(settled.mock.calls).toEqual([[{ refused }]]);
      else expect(toast.error.mock.calls).toMatchObject([["Not added", { description: refused }]]);

      upload.mockResolvedValue(undefined);
      await expect(uploads.uploadToLibrary(file)).resolves.toMatchObject({ id: "ast_1" });
    },
  );
});

describe("the library's own calls", () => {
  const stored = (status: Asset["status"]) => ({ id: "ast_1", host: "storage", status }) as Asset;
  const hosted = (status: Asset["status"]) =>
    ({ id: "ast_1", host: "cloudflare", status }) as Asset;

  it("confirm a stored file, and remove one that did not arrive, in the background", async () => {
    actions.requestUploadAction.mockResolvedValue({
      asset: stored("pending"),
      protocol: "put",
      uploadUrl: "https://storage.test/put",
      headers: {},
    } as UploadTicket);
    actions.confirmAssetAction.mockResolvedValue(stored("pending"));
    actions.deleteAssetAction.mockResolvedValue(null);
    const sent = backgroundCalls.send(file, {});
    await vi.waitFor(() => expect(actions.requestUploadAction).toHaveBeenCalled());
    await vi.waitFor(() => expect(Request.last.send).toHaveBeenCalled());
    Request.last.answer(200);
    await expect(sent).resolves.toEqual({ refused: "The file did not arrive. Upload it again." });
    expect(actions.confirmAssetAction.mock.calls).toEqual([["ast_1", true]]);
    expect(actions.deleteAssetAction.mock.calls).toEqual([["ast_1", true]]);
  });

  it("wait for a video, and read it, without a status that asks for a refresh", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", globalThis);
    actions.confirmAssetAction.mockResolvedValue(hosted("processing"));
    actions.getAssetAction.mockResolvedValue(hosted("ready"));
    const waited = backgroundCalls.wait(hosted("pending"), {});
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(waited).resolves.toEqual(hosted("ready"));
    await backgroundCalls.read("ast_1");
    vi.useRealTimers();
    expect(actions.confirmAssetAction.mock.calls).toEqual([["ast_1", true]]);
    expect(actions.getAssetAction.mock.calls).toEqual([["ast_1"], ["ast_1"]]);
  });
});
