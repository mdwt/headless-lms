"use client";

import { useId } from "react";
import { CheckCircle2, ChevronDown, ChevronUp, Clock, CloudOff, Loader2, X } from "lucide-react";

import { useIsOnline } from "@/lib/use-is-online";
import { cn } from "@/lib/utils";

import type { UploadItem } from "../library-session";
import { isPaused, uploadText } from "../upload-text";

const ROOM = "--upload-tray-room";

function keepRoom(tray: HTMLElement | null) {
  if (!tray) return;
  const page = document.documentElement;
  const observer = new ResizeObserver(() => {
    const below = parseFloat(getComputedStyle(page).fontSize);
    page.style.setProperty(ROOM, `${tray.offsetHeight + below}px`);
  });
  observer.observe(tray);
  return () => {
    observer.disconnect();
    page.style.removeProperty(ROOM);
  };
}

export function UploadTray({
  uploads,
  isCollapsed,
  onCollapse,
  onDismiss,
  className,
}: {
  uploads: UploadItem[];
  isCollapsed: boolean;
  onCollapse: (isCollapsed: boolean) => void;
  onDismiss: (id: string) => void;
  className?: string;
}) {
  const isOnline = useIsOnline();
  const listId = useId();
  if (uploads.length === 0) return null;
  const { kind, text } = summaryOf(uploads, isOnline);
  const sending = uploads.filter((u) => u.status === "uploading");
  const sent = sending.reduce((sum, u) => sum + u.progress, 0) / (sending.length || 1);
  const Chevron = isCollapsed ? ChevronUp : ChevronDown;
  return (
    <section
      ref={keepRoom}
      aria-label="Uploads"
      className={cn(
        "fixed right-4 bottom-4 z-40 overflow-hidden rounded-lg border border-line bg-surface shadow-[0_16px_40px_-16px_rgba(24,24,27,0.3)]",
        !isCollapsed && "w-72",
        className,
      )}
    >
      <button
        type="button"
        aria-expanded={!isCollapsed}
        aria-controls={listId}
        onClick={() => onCollapse(!isCollapsed)}
        className="flex min-h-9 w-full items-center gap-2.5 px-3 text-left text-xs font-medium text-ink-3 outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset pointer-coarse:min-h-11"
      >
        {isCollapsed && <StateIcon kind={kind} />}
        <span className="flex-1 tabular-nums">{text}</span>
        <Chevron aria-hidden="true" className="size-4 shrink-0" />
      </button>
      {isCollapsed && sending.length > 0 && <ProgressBar fraction={sent} />}
      <ul
        id={listId}
        role="list"
        className={
          isCollapsed
            ? "sr-only"
            : "max-h-64 divide-y divide-line overflow-y-auto border-t border-line"
        }
      >
        {uploads.map((upload) => (
          <UploadRow
            key={upload.id}
            upload={upload}
            isOnline={isOnline}
            onDismiss={isCollapsed ? undefined : () => onDismiss(upload.id)}
          />
        ))}
      </ul>
    </section>
  );
}

type StateKind = "busy" | "paused" | "later" | "done" | "error";

function kindOf(upload: UploadItem, isOnline: boolean): StateKind {
  if (upload.status === "done" || upload.status === "error" || upload.status === "later") {
    return upload.status;
  }
  return isPaused(upload, isOnline) ? "paused" : "busy";
}

function summaryOf(uploads: UploadItem[], isOnline: boolean): { kind: StateKind; text: string } {
  const count = (status: UploadItem["status"]) => uploads.filter((u) => u.status === status).length;
  const kinds = uploads.map((upload) => kindOf(upload, isOnline));
  const order: StateKind[] = ["busy", "paused", "error", "later", "done"];
  const kind = order.find((k) => kinds.includes(k)) ?? "done";
  if (count("uploading") > 0) return { kind, text: `Uploading ${count("uploading")}` };
  if (count("processing") > 0) return { kind, text: `Processing ${count("processing")}` };
  if (kind === "error") return { kind, text: `${count("error")} failed` };
  return { kind, text: "Uploads" };
}

function StateIcon({ kind }: { kind: StateKind }) {
  switch (kind) {
    case "done":
      return <CheckCircle2 className="size-4 shrink-0 text-success" />;
    case "error":
      return <X className="size-4 shrink-0 text-danger" />;
    case "later":
      return <Clock className="size-4 shrink-0 text-ink-4" />;
    case "paused":
      return <CloudOff className="size-4 shrink-0 text-ink-4" />;
    case "busy":
      return <Loader2 className="size-4 shrink-0 animate-spin text-ink-4" />;
  }
}

function ProgressBar({ fraction, className }: { fraction: number; className?: string }) {
  return (
    <span className={cn("block h-1 overflow-hidden bg-surface-3", className)}>
      <span
        className="block h-full bg-brand transition-[width] duration-200"
        style={{ width: `${Math.round(fraction * 100)}%` }}
      />
    </span>
  );
}

function UploadRow({
  upload,
  isOnline,
  onDismiss,
}: {
  upload: UploadItem;
  isOnline: boolean;
  onDismiss?: () => void;
}) {
  const { name, status } = upload;
  const isTextHidden = status === "done" || (status === "uploading" && !isPaused(upload, isOnline));
  return (
    <li className="flex items-center gap-2.5 px-3 py-2">
      <StateIcon kind={kindOf(upload, isOnline)} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="truncate text-sm text-ink">{name}</p>
        {status === "uploading" && (
          <ProgressBar fraction={upload.progress} className="rounded-full" />
        )}
        <p
          role="status"
          className={cn(
            "text-xs text-pretty break-words tabular-nums",
            status === "error" ? "text-danger" : "text-ink-3",
            isTextHidden && "sr-only",
          )}
        >
          <span className="sr-only">{name}: </span>
          {uploadText(upload, isOnline)}
        </p>
      </div>
      {status !== "uploading" && onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={`Dismiss ${name}`}
          className="grid size-5 shrink-0 place-items-center rounded text-ink-4 outline-none hover:text-ink focus-visible:text-ink focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          <X className="size-3.5" />
        </button>
      )}
    </li>
  );
}
