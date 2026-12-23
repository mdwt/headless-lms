import { unstable_rethrow } from "next/navigation";
import { toast } from "sonner";

import type { Asset, ListParams, Paginated } from "@/lib/api/types";

import { isRefusal, UNREACHABLE, type Refusal } from "../../../lib/api/refusal";

import { keepReadyRows } from "./asset-state";
import { answerOf, ENDED_BY, isNotReady, NOT_READY_TEXT, readDelay } from "./upload-flow";

export interface UploadItem {
  id: string;
  assetId: string | null;
  name: string;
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
  rows: Asset[];
  total: number;
  uploads: UploadItem[];
  sent: ReadonlyMap<string, Asset["status"]>;
}

export interface LibraryCalls {
  send(
    file: File,
    options: { onProgress: (fraction: number) => void; onSent: () => void },
  ): Promise<Asset | Refusal>;
  wait(
    asset: Asset,
    options: {
      onStage: (stage: "processing", percent: number | null) => void;
      signal: AbortSignal | undefined;
    },
  ): Promise<Asset | Refusal>;
  list(params: ListParams): Promise<Paginated<Asset> | Refusal>;
  read(id: string, knownStatus: Asset["status"]): Promise<Asset | Refusal>;
}

const DONE_SHOWN_FOR = 2500;

const isMoving = (status: Asset["status"]) => status === "pending" || status === "processing";

export function createLibrarySession(calls: LibraryCalls, first: LibraryPage) {
  let state: LibraryState = {
    rows: first.rows,
    total: first.total,
    uploads: [],
    sent: new Map(),
  };
  let params = first.params;
  let nextId = 0;
  let poll: { timer?: ReturnType<typeof setTimeout> } | null = null;
  const listeners = new Set<() => void>();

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
  }

  function finish({ id, name }: Pick<UploadItem, "id" | "name">) {
    patchUpload(id, { progress: 1, status: "done", reason: null });
    toast.success("Uploaded", { description: name });
    setTimeout(() => dismiss(id), DONE_SHOWN_FOR);
  }

  function settle(assetId: string, status: Asset["status"], reason: string | null) {
    if (!state.sent.has(assetId) || state.sent.get(assetId) === status) return;
    update({ sent: new Map(state.sent).set(assetId, status) });
    const upload = state.uploads.find((u) => u.assetId === assetId && u.status === "later");
    if (!upload) return;
    if (status === "ready") finish(upload);
    else if (status === "failed") patchUpload(upload.id, { status: "error", reason });
    else patchUpload(upload.id, { reason });
  }

  function see({ id, status, failureReason }: Asset) {
    const reason = {
      pending: NOT_READY_TEXT.upload_unconfirmed,
      processing: NOT_READY_TEXT.upload_processing,
      failed: failureReason ?? "The video could not be processed.",
      ready: null,
    }[status];
    settle(id, status, reason);
  }

  function put(rows: Asset[], total: number) {
    update({ rows: keepReadyRows(state.rows, rows), total });
    rows.forEach(see);
  }

  function isAwaiting() {
    return (
      state.rows.some((asset) => asset.status === "processing") ||
      [...state.sent.values()].some(isMoving)
    );
  }

  function stop() {
    clearTimeout(poll?.timer);
    poll = null;
  }

  function followUp() {
    const isWanted = listeners.size > 0 && isAwaiting();
    if (!isWanted) stop();
    else if (!poll) schedule(0);
  }

  function schedule(readsSoFar: number) {
    const own: typeof poll = {};
    poll = own;
    own.timer = setTimeout(async () => {
      const page = await answerOf(() => calls.list(params));
      if (poll !== own) return;
      if (page && !isRefusal(page)) put(page.rows, page.total);
      await readUnlisted();
      if (poll === own) schedule(readsSoFar + 1);
    }, readDelay(readsSoFar));
  }

  async function readUnlisted() {
    const listed = new Set(state.rows.map((asset) => asset.id));
    const unlisted = [...state.sent].filter(([id, status]) => isMoving(status) && !listed.has(id));
    await Promise.all(
      unlisted.map(async ([id, status]) => {
        const answer = await answerOf(() => calls.read(id, status));
        if (!answer) return;
        if (!isRefusal(answer)) return see(answer);
        const ended = ENDED_BY.get(answer.status ?? 0);
        if (ended) settle(id, "failed", ended);
      }),
    );
  }

  async function send(file: File, signal: AbortSignal | undefined) {
    const id = `u${nextId++}`;
    const fail = (reason: string) => {
      patchUpload(id, { status: "error", reason });
      toast.error("Upload failed", { description: reason });
    };
    update({
      uploads: [
        ...state.uploads,
        {
          id,
          assetId: null,
          name: file.name,
          progress: 0,
          percent: null,
          reason: null,
          status: "uploading",
        },
      ],
    });
    try {
      const sent = await calls.send(file, {
        onProgress: (progress) => patchUpload(id, { progress }),
        onSent: () => patchUpload(id, { status: "confirming" }),
      });
      const asset = isRefusal(sent)
        ? sent
        : await calls.wait(sent, {
            onStage: (status, percent) => patchUpload(id, { status, percent }),
            signal,
          });
      if (!isRefusal(asset)) return finish({ id, name: file.name });
      if (!isNotReady(asset)) return fail(asset.refused);
      const { assetId, code, refused } = asset;
      patchUpload(id, { assetId, status: "later", reason: refused });
      const status = code === "upload_processing" ? "processing" : "pending";
      update({ sent: new Map(state.sent).set(assetId, status) });
    } catch (err) {
      unstable_rethrow(err);
      if (!signal?.aborted) fail(UNREACHABLE);
    }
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
    show(page: LibraryPage) {
      if (page.params !== params) stop();
      params = page.params;
      put(page.rows, page.total);
    },
    replace(asset: Asset) {
      update({ rows: state.rows.map((row) => (row.id === asset.id ? asset : row)) });
      see(asset);
    },
    forget(assetId: string) {
      const sent = new Map(state.sent);
      sent.delete(assetId);
      update({ sent, uploads: state.uploads.filter((u) => u.assetId !== assetId) });
    },
    send,
    dismiss,
  };
}
