"use client";

import { unstable_rethrow } from "next/navigation";
import {
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  useTransition,
  type DragEvent,
  type ReactNode,
} from "react";
import { CheckCircle2, Clock, Loader2, Search, Upload, UploadCloud, X } from "lucide-react";
import { toast } from "sonner";

import { isRefusal, UNREACHABLE } from "@/lib/api/refusal";
import { usePermissions } from "@/lib/auth/permissions-context";
import type { Asset, AssetKind, ListParams } from "@/lib/api/types";
import { useDataTable } from "@/components/data-table/use-data-table";
import { useLeaveSignal } from "@/lib/use-leave-signal";
import { cn } from "@/lib/utils";

import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Pagination } from "@/components/data-table/pagination";
import { AssetCard } from "./_components/asset-card";
import { AssetPreviewDialog } from "./_components/asset-preview-dialog";
import { deleteAssetAction, getAssetAction, listAssetsAction } from "./actions";
import { copyLink, freshLink } from "./asset-link";
import { anyAwaited, keepReadyRows } from "./asset-state";
import { isNotReady, readDelay } from "./upload-flow";
import { uploadToLibrary, waitUntilReady } from "./upload-to-storage";
import { followRow, type UploadItem } from "./upload-tray";

const KIND_TABS: { label: string; value: "all" | AssetKind }[] = [
  { label: "All", value: "all" },
  { label: "Images", value: "image" },
  { label: "Video", value: "video" },
  { label: "Audio", value: "audio" },
  { label: "Files", value: "document" },
];

/** Deep-equal on the small, JSON-safe `ListParams` shape (both sides built by
 *  the same `parseListParams`, so key order is stable). */
function sameParams(a: ListParams, b: ListParams): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

// Media view (client): rows come in as props; upload and delete go through server actions.
function MediaViewInner({
  rows: serverRows,
  total: serverTotal,
  params,
}: {
  rows: Asset[];
  total: number;
  params: ListParams;
}) {
  const permissions = usePermissions();
  const canUpload = permissions.has("media:write");
  const canDelete = permissions.has("media:delete");
  const state = useDataTable({ pageSize: params.pageSize, initialSort: params.sort });
  const leaveSignal = useLeaveSignal();
  const [rows, setRows] = useState(serverRows);
  const [total, setTotal] = useState(serverTotal);
  const [syncedRows, setSyncedRows] = useState(serverRows);

  if (serverRows !== syncedRows) {
    setSyncedRows(serverRows);
    setRows(keepReadyRows(rows, serverRows));
    setTotal(serverTotal);
  }

  // Navigation in flight: URL is ahead of the rows the server rendered.
  const isStale = !sameParams(state.params, params);

  const [isDeleting, startDelete] = useTransition();

  const [preview, setPreview] = useState<Asset | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [toDelete, setToDelete] = useState<Asset | null>(null);
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [sentIds, setSentIds] = useState<ReadonlySet<string>>(new Set());
  const [dragging, setDragging] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  const shownPreview = preview && (rows.find((row) => row.id === preview.id) ?? preview);
  const followed = uploads.map((upload) => followRow(upload, rows));
  if (followed.some((upload, i) => upload !== uploads[i])) setUploads(followed);
  const awaiting = anyAwaited(rows, sentIds) || uploads.some((u) => u.status === "later");

  useEffect(() => {
    if (!awaiting) return;
    let timer = 0;
    let left = false;
    const scheduleRead = (readsSoFar: number) => {
      timer = window.setTimeout(async () => {
        try {
          const page = await listAssetsAction(params);
          if (!left && !isRefusal(page)) {
            setRows((shown) => keepReadyRows(shown, page.rows));
            setTotal(page.total);
          }
        } catch (e) {
          unstable_rethrow(e);
        }
        if (!left) scheduleRead(readsSoFar + 1);
      }, readDelay(readsSoFar));
    };
    scheduleRead(0);
    return () => {
      left = true;
      window.clearTimeout(timer);
    };
  }, [awaiting, params]);

  const activeKind =
    (state.columnFilters.find((f) => f.id === "kind")?.value as string[] | undefined)?.[0] ?? "all";

  function setKind(value: "all" | AssetKind) {
    state.setColumnFilters(value === "all" ? [] : [{ id: "kind", value: [value] }]);
  }

  function patchUpload(id: string, patch: Partial<UploadItem>) {
    setUploads((list) => list.map((u) => (u.id === id ? { ...u, ...patch } : u)));
  }

  function onChecked(asset: Asset) {
    setPreview(asset);
    setRows((shown) => shown.map((row) => (row.id === asset.id ? asset : row)));
  }

  async function sendFile(file: File) {
    const id = `u${seq.current++}`;
    const signal = leaveSignal();
    const fail = (description: string) => {
      patchUpload(id, { status: "error", reason: description });
      toast.error("Upload failed", { description });
    };
    setUploads((list) => [
      ...list,
      {
        id,
        assetId: null,
        name: file.name,
        progress: 0,
        percent: null,
        reason: null,
        status: "uploading",
      },
    ]);
    try {
      const sent = await uploadToLibrary(file, {
        onProgress: (f) => patchUpload(id, { progress: f }),
      });
      const asset = isRefusal(sent)
        ? sent
        : await waitUntilReady(sent, {
            onStage: (status, percent) => patchUpload(id, { status, percent }),
            signal,
          });
      if (isRefusal(asset)) {
        if (isNotReady(asset)) {
          const { assetId, refused } = asset;
          setSentIds((ids) => new Set(ids).add(assetId));
          patchUpload(id, { assetId, status: "later", reason: refused });
        } else {
          fail(asset.refused);
        }
        return;
      }
      patchUpload(id, { progress: 1, status: "done" });
      toast.success("Uploaded", { description: file.name });
      window.setTimeout(() => setUploads((l) => l.filter((u) => u.id !== id)), 2500);
    } catch (e) {
      unstable_rethrow(e);
      if (signal?.aborted) return;
      fail(UNREACHABLE);
    }
  }

  function handleFiles(files: FileList | File[] | null) {
    if (!files) return;
    for (const file of Array.from(files)) void sendFile(file);
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    if (canUpload) handleFiles(e.dataTransfer.files);
  }

  const confirmDelete = useCallback(() => {
    if (!toDelete) return;
    const asset = toDelete;
    startDelete(async () => {
      try {
        const refusal = await deleteAssetAction(asset.id);
        if (refusal) {
          toast.error("Couldn't delete file", { description: refusal.refused });
          if (refusal.code === "conflict") {
            setToDelete(null);
            setPreview(asset);
            setPreviewOpen(true);
          }
          return;
        }
        toast.success("File deleted");
        setUploads((list) => list.filter((u) => u.assetId !== asset.id));
        setToDelete(null);
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't delete file", { description: UNREACHABLE });
      }
    });
  }, [toDelete]);

  const hasFilters = state.search.length > 0 || activeKind !== "all";
  const showGrid = rows.length > 0;

  return (
    <div
      className="flex flex-col gap-6"
      onDragOver={(e) => {
        e.preventDefault();
        if (canUpload && !dragging) setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={onDrop}
    >
      <input
        ref={inputRef}
        type="file"
        name="files"
        multiple
        className="hidden"
        onChange={(e) => {
          handleFiles(e.target.files);
          e.target.value = "";
        }}
      />

      <PageHeader
        title="Media library"
        actions={
          canUpload ? (
            <Button variant="primary" onClick={() => inputRef.current?.click()}>
              <Upload />
              Upload
            </Button>
          ) : undefined
        }
      />

      {/* toolbar: search + kind tabs */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-4" />
          <Input
            value={state.search}
            onChange={(e) => state.setSearch(e.target.value)}
            placeholder="Search files…"
            aria-label="Search media"
            className="pl-9"
          />
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-line bg-surface-2 p-0.5">
          {KIND_TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              onClick={() => setKind(tab.value)}
              aria-pressed={activeKind === tab.value}
              className={cn(
                "rounded-md px-3 py-1 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
                activeKind === tab.value
                  ? "bg-surface text-ink shadow-sm ring-1 ring-ink/5"
                  : "text-ink-3 hover:text-ink",
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* content */}
      {showGrid ? (
        <>
          <div className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {rows.map((asset) => (
              <AssetCard
                key={asset.id}
                asset={asset}
                wasSent={sentIds.has(asset.id)}
                onPreview={(a) => {
                  setPreview(a);
                  setPreviewOpen(true);
                }}
                onCopyLink={async (a) => {
                  try {
                    await copyLink(freshLink(a.id, "url", getAssetAction));
                    toast.success("Link copied");
                  } catch (e) {
                    unstable_rethrow(e);
                    toast.error("Couldn't copy link", { description: (e as Error).message });
                  }
                }}
                onDelete={canDelete ? (a) => setToDelete(a) : undefined}
              />
            ))}
          </div>
          <Pagination
            page={state.page}
            pageSize={state.pageSize}
            total={total}
            onPageChange={state.setPage}
            onPageSizeChange={state.setPageSize}
            isFetching={isStale || isDeleting}
          />
        </>
      ) : hasFilters ? (
        <StatePanel title="No matching media" description="Try a different search or filter." />
      ) : canUpload ? (
        <Dropzone onBrowse={() => inputRef.current?.click()} />
      ) : (
        <StatePanel title="No media yet" description="Files uploaded to the library appear here." />
      )}

      {/* full-page drag overlay */}
      {dragging && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-ink/30 backdrop-blur-[1px]">
          <div className="flex flex-col items-center gap-2 rounded-card border-2 border-dashed border-surface/60 bg-surface px-10 py-8 text-ink shadow-lg">
            <UploadCloud className="size-7 text-brand" />
            <p className="font-medium">Drop to upload</p>
          </div>
        </div>
      )}

      <UploadTray
        uploads={uploads}
        onDismiss={(id) => setUploads((l) => l.filter((u) => u.id !== id))}
      />

      <AssetPreviewDialog
        asset={shownPreview}
        wasSent={!!shownPreview && sentIds.has(shownPreview.id)}
        onChecked={onChecked}
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        onDelete={
          canDelete
            ? (a) => {
                setPreviewOpen(false);
                setToDelete(a);
              }
            : undefined
        }
      />

      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(o) => !o && setToDelete(null)}
        title="Delete this file?"
        description={
          <>
            This permanently deletes{" "}
            <span className="font-medium text-ink">{toDelete?.filename}</span> from your media
            library. This can&apos;t be undone.
          </>
        }
        confirmLabel="Delete file"
        pending={isDeleting}
        onConfirm={confirmDelete}
      />
    </div>
  );
}

export function MediaView(props: { rows: Asset[]; total: number; params: ListParams }) {
  // `useDataTable` reads `useSearchParams()`, which requires a Suspense boundary.
  return (
    <Suspense fallback={null}>
      <MediaViewInner {...props} />
    </Suspense>
  );
}

function Dropzone({ onBrowse }: { onBrowse: () => void }) {
  return (
    <button
      type="button"
      onClick={onBrowse}
      className="flex flex-col items-center justify-center gap-3 rounded-card border-2 border-dashed border-line-strong bg-surface px-6 py-16 text-center transition-colors hover:border-brand/40 hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring/40 outline-none"
    >
      <span className="grid size-11 place-items-center rounded-full bg-surface-2 text-ink-3">
        <UploadCloud className="size-5" />
      </span>
      <span className="flex flex-col gap-1">
        <span className="font-medium text-ink">Upload your first file</span>
        <span className="text-sm text-ink-3">Drag and drop here, or click to browse.</span>
      </span>
    </button>
  );
}

function UploadTray({
  uploads,
  onDismiss,
}: {
  uploads: UploadItem[];
  onDismiss: (id: string) => void;
}) {
  if (uploads.length === 0) return null;
  const uploading = uploads.filter((u) => u.status === "uploading").length;
  const processing = uploads.filter((u) => u.status === "processing").length;
  return (
    <div className="fixed right-4 bottom-4 z-40 w-72 overflow-hidden rounded-lg border border-line bg-surface shadow-[0_16px_40px_-16px_rgba(24,24,27,0.3)]">
      <div className="border-b border-line px-3 py-2 text-xs font-medium text-ink-3">
        {uploading > 0
          ? `Uploading ${uploading}`
          : processing > 0
            ? `Processing ${processing}`
            : "Uploads"}
      </div>
      <ul role="list" className="max-h-64 divide-y divide-line overflow-y-auto">
        {uploads.map((u) => (
          <li key={u.id} className="flex items-center gap-2.5 px-3 py-2">
            <span className="shrink-0">
              {u.status === "done" ? (
                <CheckCircle2 className="size-4 text-success" />
              ) : u.status === "error" ? (
                <X className="size-4 text-danger" />
              ) : u.status === "later" ? (
                <Clock className="size-4 text-ink-4" />
              ) : (
                <Loader2 className="size-4 animate-spin text-ink-4" />
              )}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <p className="truncate text-sm text-ink">{u.name}</p>
              {u.status === "uploading" && (
                <span className="h-1 overflow-hidden rounded-full bg-surface-3">
                  <span
                    className="block h-full rounded-full bg-brand transition-[width] duration-200"
                    style={{ width: `${Math.round(u.progress * 100)}%` }}
                  />
                </span>
              )}
              {u.status === "processing" && (
                <p className="text-xs text-ink-3 tabular-nums">
                  {u.percent === null ? "Processing" : `Processing ${u.percent}%`}
                </p>
              )}
              {u.reason && (
                <p
                  className={cn(
                    "text-xs text-pretty break-words",
                    u.status === "error" ? "text-danger" : "text-ink-3",
                  )}
                >
                  {u.reason}
                </p>
              )}
            </div>
            {u.status !== "uploading" && (
              <button
                type="button"
                onClick={() => onDismiss(u.id)}
                aria-label="Dismiss"
                className="grid size-5 shrink-0 place-items-center rounded text-ink-4 hover:text-ink"
              >
                <X className="size-3.5" />
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function StatePanel({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-card border border-line bg-surface px-6 py-16 text-center">
      <div className="flex flex-col gap-1">
        <p className="font-medium text-ink">{title}</p>
        <p className="text-sm text-ink-3">{description}</p>
      </div>
      {action}
    </div>
  );
}
