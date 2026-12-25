import { unstable_rethrow } from "next/navigation";
import { toast } from "sonner";

import type { Asset, ListParams, Paginated, UploadTicket } from "@/lib/api/types";

import { isRefusal, UNREACHABLE, type Refusal } from "@/lib/api/refusal";

import { keepReadyRows } from "./asset-state";
import type { Offer } from "./attach-upload";
import { startPoll } from "./poll";
import {
  answerOf,
  ENDED_BY,
  isNotReady,
  NOT_READY_TEXT,
  PENDING_FOLLOWED_FOR,
} from "./upload-flow";

export interface UploadItem {
  id: string;
  assetId: string | null;
  name: string;
  resumes: boolean;
  progress: number;
  percent: number | null;
  reason: string | null;
  status: "uploading" | "confirming" | "processing" | "later" | "done" | "error";
}

export interface LibraryPage {
  rows: Asset[];
  total: number;
  params: ListParams;
}

interface LibraryState {
  isShown: boolean;
  rows: Asset[];
  total: number;
  uploads: UploadItem[];
  offers: Offer[];
  sentElsewhere: number;
  isTrayCollapsed: boolean;
  sent: ReadonlyMap<string, Asset["status"]>;
}

export interface LibraryCalls {
  send(
    file: File,
    options: {
      onTicket: (ticket: UploadTicket) => void;
      onProgress: (fraction: number) => void;
      onSent: () => void;
      signal: AbortSignal;
    },
  ): Promise<Asset | Refusal>;
  wait(
    asset: Asset,
    options: {
      onStage: (stage: "processing", percent: number | null) => void;
      signal: AbortSignal;
    },
  ): Promise<Asset | Refusal>;
  list(params: ListParams): Promise<Paginated<Asset> | Refusal>;
  read(id: string): Promise<Asset | Refusal>;
}

const DONE_SHOWN_FOR = 2500;
const STOPPED: Refusal = { refused: "The upload was stopped. Upload the file again." };

export function countSending({ uploads, sentElsewhere }: LibraryState): number {
  return uploads.filter((upload) => upload.status === "uploading").length + sentElsewhere;
}

export type LibrarySession = ReturnType<typeof createLibrarySession>;

export function createLibrarySession(calls: LibraryCalls) {
  let state: LibraryState = {
    isShown: false,
    rows: [],
    total: 0,
    uploads: [],
    offers: [],
    sentElsewhere: 0,
    isTrayCollapsed: false,
    sent: new Map(),
  };
  let params: ListParams | null = null;
  let hasChanged = false;
  let changes = 0;
  let shownChanges = 0;
  let nextId = 0;
  let stopPoll: (() => void) | null = null;
  const listeners = new Set<() => void>();
  const running = new Map<string, { controller: AbortController; done?: Promise<void> }>();
  const elsewhere = new Map<AbortController, Promise<unknown>>();
  let openAgain = () => {};
  const untilOpenAgain = () =>
    new Promise<void>((resolve) => {
      openAgain = resolve;
    });
  let reopened = untilOpenAgain();
  const sentAt = new Map<string, number>();

  function update(patch: Partial<LibraryState>) {
    state = { ...state, ...patch };
    listeners.forEach((notify) => notify());
    followUp();
  }

  function patchUpload(id: string, patch: Partial<UploadItem>) {
    update({ uploads: state.uploads.map((u) => (u.id === id ? { ...u, ...patch } : u)) });
  }

  function dismiss(id: string) {
    update({ uploads: state.uploads.filter((u) => u.id !== id) });
    running.get(id)?.controller.abort();
  }

  function finish({ id, name }: Pick<UploadItem, "id" | "name">) {
    patchUpload(id, { progress: 1, status: "done", reason: null });
    toast.success("Uploaded", { description: name });
    setTimeout(() => dismiss(id), DONE_SHOWN_FOR);
  }

  function settle(assetId: string, status: Asset["status"], reason: string | null) {
    if (!state.sent.has(assetId) || state.sent.get(assetId) === status) return false;
    hasChanged = true;
    update({ sent: new Map(state.sent).set(assetId, status) });
    const upload = state.uploads.find((u) => u.assetId === assetId && u.status === "later");
    if (upload && status === "ready") finish(upload);
    else if (upload && status === "failed") patchUpload(upload.id, { status: "error", reason });
    else if (upload) patchUpload(upload.id, { reason });
    return true;
  }

  function see({ id, status, failureReason }: Asset) {
    const reason = {
      pending: NOT_READY_TEXT.upload_unconfirmed,
      processing: NOT_READY_TEXT.upload_processing,
      failed: failureReason ?? "The video could not be processed.",
      ready: null,
    }[status];
    return settle(id, status, reason);
  }

  function put(rows: Asset[], total: number) {
    update({ isShown: true, rows: keepReadyRows(state.rows, rows), total });
    rows.forEach(see);
  }

  async function readPage(isCurrent: () => boolean = () => true) {
    if (!params) return;
    const asked = params;
    const upTo = changes;
    const page = await answerOf(() => calls.list(asked));
    if (!page || isRefusal(page) || params !== asked || !isCurrent()) return;
    if (upTo < shownChanges) return;
    shownChanges = upTo;
    put(page.rows, page.total);
  }

  function catchUp() {
    hasChanged = true;
    changes++;
    void readPage();
    followUp();
  }

  function isBehind() {
    return params !== null && shownChanges < changes;
  }

  function isFollowed(assetId: string) {
    const status = state.sent.get(assetId);
    if (status !== "pending") return status === "processing";
    const isInTray = state.uploads.some((u) => u.assetId === assetId);
    return isInTray && Date.now() - (sentAt.get(assetId) ?? 0) < PENDING_FOLLOWED_FOR;
  }

  function isAwaiting() {
    return (
      isBehind() ||
      state.rows.some((asset) => asset.status === "processing") ||
      [...state.sent.keys()].some(isFollowed)
    );
  }

  function stop() {
    stopPoll?.();
    stopPoll = null;
  }

  function followUp() {
    const isWanted = listeners.size > 0 && isAwaiting();
    if (!isWanted) stop();
    else stopPoll ??= startPoll(ask);
  }

  async function ask(isCurrent: () => boolean) {
    await readPage(isCurrent);
    if (!isCurrent()) return;
    await readUnlisted();
    if (isCurrent()) followUp();
  }

  async function readUnlisted() {
    const listed = new Set(state.rows.map((asset) => asset.id));
    const unlisted = [...state.sent].filter(([id]) => isFollowed(id) && !listed.has(id));
    await Promise.all(
      unlisted.map(async ([id]) => {
        const answer = await answerOf(() => calls.read(id));
        if (!answer) return;
        const ended = isRefusal(answer) && ENDED_BY.get(answer.status ?? 0);
        const isNews = isRefusal(answer) ? !!ended && settle(id, "failed", ended) : see(answer);
        if (isNews) catchUp();
      }),
    );
  }

  function send(file: File): Promise<void> {
    const id = `u${nextId++}`;
    const controller = new AbortController();
    running.set(id, { controller });
    update({
      uploads: [
        ...state.uploads,
        {
          id,
          assetId: null,
          name: file.name,
          resumes: false,
          progress: 0,
          percent: null,
          reason: null,
          status: "uploading",
        },
      ],
    });
    const done = carry(id, file, controller.signal);
    running.set(id, { controller, done });
    return done;
  }

  async function carry(id: string, file: File, signal: AbortSignal) {
    let bytesSentAt = Date.now();
    let isProcessing = false;
    const fail = (reason: string) => {
      patchUpload(id, { status: "error", reason });
      toast.error("Upload failed", { description: reason });
    };
    try {
      const sent = await calls.send(file, {
        onTicket: ({ asset, protocol }) =>
          patchUpload(id, { assetId: asset.id, resumes: protocol !== "put" }),
        onProgress: (progress) => patchUpload(id, { progress }),
        onSent: () => {
          bytesSentAt = Date.now();
          patchUpload(id, { status: "confirming" });
        },
        signal,
      });
      const asset = isRefusal(sent)
        ? sent
        : await calls.wait(sent, {
            onStage: (status, percent) => {
              patchUpload(id, { status, percent });
              if (!isProcessing) catchUp();
              isProcessing = true;
            },
            signal,
          });
      if (signal.aborted) return;
      if (!isRefusal(asset)) {
        finish({ id, name: file.name });
      } else if (!isNotReady(asset)) {
        fail(asset.refused);
      } else {
        const { assetId, code, refused } = asset;
        patchUpload(id, { assetId, status: "later", reason: refused });
        const status = code === "upload_processing" ? "processing" : "pending";
        sentAt.set(assetId, bytesSentAt);
        update({ sent: new Map(state.sent).set(assetId, status) });
      }
      catchUp();
    } catch (err) {
      unstable_rethrow(err);
      if (!signal.aborted) fail(UNREACHABLE);
    } finally {
      running.delete(id);
    }
  }

  async function follow(
    send: (options: { signal: AbortSignal; onSent: () => void }) => Promise<Asset | Refusal>,
  ): Promise<Asset | Refusal> {
    const isOpenAgain = reopened;
    const controller = new AbortController();
    const { signal } = controller;
    const count = () => update({ sentElsewhere: elsewhere.size });
    const onSent = () => {
      if (elsewhere.delete(controller)) count();
    };
    const sending = send({ signal, onSent });
    elsewhere.set(controller, sending);
    count();
    try {
      const answer = await sending;
      if (!signal.aborted) return answer;
    } catch (err) {
      if (!signal.aborted) throw err;
    } finally {
      onSent();
    }
    await isOpenAgain;
    return STOPPED;
  }

  function offer(given: Offer) {
    const { offers } = state;
    if (offers.some(({ id }) => id === given.id)) {
      update({ offers: offers.map((held) => (held.id === given.id ? given : held)) });
      return;
    }
    const others = offers.filter(({ field }) => !field || field !== given.field);
    update({ offers: [...others, given], isTrayCollapsed: false });
  }

  function withdraw({ id, field }: Pick<Offer, "id" | "field">) {
    update({
      offers: state.offers.filter((held) => held.id !== id && (!field || held.field !== field)),
    });
  }

  return {
    state: () => state,
    subscribe(notify: () => void) {
      listeners.add(notify);
      followUp();
      return () => {
        listeners.delete(notify);
        followUp();
      };
    },
    hide() {
      stop();
      params = null;
      update({ isShown: false, rows: [], total: 0 });
    },
    show(page: LibraryPage) {
      const isReturn = !state.isShown;
      if (page.params !== params) stop();
      params = page.params;
      put(page.rows, page.total);
      if (isReturn && hasChanged) catchUp();
    },
    replace(asset: Asset) {
      update({ rows: state.rows.map((row) => (row.id === asset.id ? asset : row)) });
      see(asset);
    },
    forget(assetId: string) {
      const gone = state.uploads.filter((u) => u.assetId === assetId);
      const sent = new Map(state.sent);
      sent.delete(assetId);
      update({ sent, uploads: state.uploads.filter((u) => !gone.includes(u)) });
      gone.forEach((u) => running.get(u.id)?.controller.abort());
    },
    async close() {
      const sending = state.uploads.filter((u) => u.status === "uploading");
      const stopped = sending.map((u) => running.get(u.id)?.done);
      stopped.push(...[...elsewhere.values()].map(async (sending) => void (await sending)));
      running.forEach(({ controller }) => controller.abort());
      elsewhere.forEach((_, controller) => controller.abort());
      elsewhere.clear();
      update({ uploads: [], sentElsewhere: 0, sent: new Map() });
      await Promise.allSettled(stopped);
    },
    reopen() {
      openAgain();
      reopened = untilOpenAgain();
    },
    collapseTray(isTrayCollapsed: boolean) {
      update({ isTrayCollapsed });
    },
    send,
    follow,
    offer,
    withdraw,
    dismiss,
  };
}
