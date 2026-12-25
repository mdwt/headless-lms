"use client";

import { useId, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Clock,
  CloudOff,
  Loader2,
  X,
} from "lucide-react";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { publishHeight } from "@/lib/publish-height";
import { useIsOnline } from "@/lib/use-is-online";
import { cn } from "@/lib/utils";

import type { Offer } from "../attach-upload";
import type { UploadItem } from "../library-session";
import { isPaused, uploadText } from "../upload-text";

const keepRoom = publishHeight("--upload-tray-room", 1);

export function UploadTray({
  uploads,
  offers,
  isCollapsed,
  onCollapse,
  onDismiss,
  onWithdraw,
}: {
  uploads: UploadItem[];
  offers: Offer[];
  isCollapsed: boolean;
  onCollapse: (isCollapsed: boolean) => void;
  onDismiss: (id: string) => void;
  onWithdraw: (offer: Pick<Offer, "id">) => void;
}) {
  const [leaving, setLeaving] = useState<Offer | null>(null);
  const [cancelling, setCancelling] = useState<UploadItem | null>(null);
  return (
    <>
      {uploads.length + offers.length > 0 && (
        <Tray
          uploads={uploads}
          offers={offers}
          isCollapsed={isCollapsed}
          onCollapse={onCollapse}
          onDismiss={onDismiss}
          onCancel={setCancelling}
          onLeave={setLeaving}
        />
      )}
      <div role="status" aria-live="polite" aria-atomic="false" className="sr-only">
        {offers.map(({ id, name, text }) => (
          <p key={id}>
            {name}: {text}
          </p>
        ))}
      </div>
      <ConfirmDialog
        open={leaving !== null}
        onOpenChange={(open) => !open && setLeaving(null)}
        title="Dismiss file?"
        description={
          <>
            <span className="font-medium break-words text-ink">{leaving?.name}</span>{" "}
            {leaving?.closing}
          </>
        }
        confirmLabel="Dismiss file"
        onConfirm={() => {
          if (leaving) onWithdraw({ id: leaving.id });
          setLeaving(null);
        }}
      />
      <ConfirmDialog
        open={cancelling !== null}
        onOpenChange={(open) => !open && setCancelling(null)}
        title="Stop this upload?"
        description={
          <>
            <span className="font-medium break-words text-ink">{cancelling?.name}</span> stops
            uploading and is not added to the library.
          </>
        }
        confirmLabel="Stop upload"
        cancelLabel="Keep uploading"
        onConfirm={() => {
          if (cancelling) onDismiss(cancelling.id);
          setCancelling(null);
        }}
      />
    </>
  );
}

function Tray({
  uploads,
  offers,
  isCollapsed,
  onCollapse,
  onDismiss,
  onCancel,
  onLeave,
}: {
  uploads: UploadItem[];
  offers: Offer[];
  isCollapsed: boolean;
  onCollapse: (isCollapsed: boolean) => void;
  onDismiss: (id: string) => void;
  onCancel: (upload: UploadItem) => void;
  onLeave: (offer: Offer) => void;
}) {
  const isOnline = useIsOnline();
  const listId = useId();
  const { kind, parts, failed } = summaryOf(uploads, offers, isOnline);
  const sending = uploads.filter((u) => u.status === "uploading");
  const sent = sending.reduce((sum, u) => sum + u.progress, 0) / (sending.length || 1);
  const Chevron = isCollapsed ? ChevronUp : ChevronDown;
  return (
    <section
      ref={keepRoom}
      aria-label="Uploads"
      className={cn(
        "fixed right-4 bottom-[calc(1rem+var(--bottom-bar-height,0px))] z-40 overflow-hidden rounded-lg border border-line bg-surface shadow-[0_16px_40px_-16px_rgba(24,24,27,0.3)]",
        !isCollapsed && "w-72",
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
        <span className="flex-1 tabular-nums">
          {parts.join(", ")}
          {parts.length > 0 && failed && ", "}
          {failed && <span className="text-danger">{failed}</span>}
        </span>
        <Chevron aria-hidden="true" className="size-4 shrink-0" />
      </button>
      {isCollapsed && sending.length > 0 && <ProgressBar fraction={sent} />}
      <ul
        id={listId}
        role="list"
        className={
          isCollapsed
            ? "sr-only"
            : "max-h-[min(16rem,40dvh)] divide-y divide-line overflow-y-auto border-t border-line"
        }
      >
        {offers.map((offer) => (
          <OfferRow
            key={offer.id}
            offer={offer}
            onLeave={isCollapsed ? undefined : () => onLeave(offer)}
          />
        ))}
        {uploads.map((upload) => (
          <UploadRow
            key={upload.id}
            upload={upload}
            isOnline={isOnline}
            onDismiss={isCollapsed ? undefined : () => onDismiss(upload.id)}
            onCancel={isCollapsed ? undefined : () => onCancel(upload)}
          />
        ))}
      </ul>
    </section>
  );
}

type StateKind = "busy" | "paused" | "waiting" | "later" | "done" | "error";

function kindOf(upload: UploadItem, isOnline: boolean): StateKind {
  if (upload.status === "done" || upload.status === "error" || upload.status === "later") {
    return upload.status;
  }
  return isPaused(upload, isOnline) ? "paused" : "busy";
}

function summaryOf(uploads: UploadItem[], offers: Offer[], isOnline: boolean) {
  const count = (status: UploadItem["status"]) => uploads.filter((u) => u.status === status).length;
  const kinds = [
    ...uploads.map((upload) => kindOf(upload, isOnline)),
    ...offers.map(({ isBusy }): StateKind => (isBusy ? "busy" : "waiting")),
  ];
  const order: StateKind[] = ["busy", "paused", "waiting", "error", "later", "done"];
  const kind = order.find((k) => kinds.includes(k)) ?? "done";
  const failed = count("error") > 0 ? `${count("error")} failed` : null;
  const parts: string[] = [];
  if (count("uploading") > 0) parts.push(`Uploading ${count("uploading")}`);
  else if (count("processing") > 0) parts.push(`Processing ${count("processing")}`);
  if (offers.length > 0) parts.push(`${offers.length} to finish`);
  if (parts.length === 0 && !failed) parts.push("Uploads");
  return { kind, parts, failed };
}

function StateIcon({ kind }: { kind: StateKind }) {
  switch (kind) {
    case "done":
      return <CheckCircle2 className="size-4 shrink-0 text-success" />;
    case "error":
      return <X className="size-4 shrink-0 text-danger" />;
    case "waiting":
      return <CircleAlert className="size-4 shrink-0 text-warning" />;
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

function OfferRow({ offer, onLeave }: { offer: Offer; onLeave?: () => void }) {
  const { name, text, label, isBusy, press } = offer;
  return (
    <li className="flex items-start gap-2.5 px-3 py-2.5">
      <span className="flex h-5 items-center">
        <StateIcon kind={isBusy ? "busy" : "waiting"} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
        <p className="w-full truncate text-sm text-ink">{name}</p>
        <p className="text-xs text-pretty text-ink-3">{text}</p>
        {onLeave && (
          <Button
            size="sm"
            aria-disabled={isBusy}
            aria-label={`${label}: ${name}`}
            onClick={isBusy ? undefined : press}
            className="mt-1 aria-disabled:cursor-default aria-disabled:opacity-50 pointer-coarse:h-11"
          >
            {label}
          </Button>
        )}
      </div>
      {onLeave && !isBusy && <DismissButton label={`Dismiss ${name}`} onClick={onLeave} />}
    </li>
  );
}

function DismissButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="grid size-5 shrink-0 place-items-center rounded text-ink-4 outline-none hover:text-ink focus-visible:text-ink focus-visible:ring-2 focus-visible:ring-ring/60"
    >
      <X className="size-3.5" />
    </button>
  );
}

function UploadRow({
  upload,
  isOnline,
  onDismiss,
  onCancel,
}: {
  upload: UploadItem;
  isOnline: boolean;
  onDismiss?: () => void;
  onCancel?: () => void;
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
      {status === "uploading" && onCancel && (
        <DismissButton label={`Stop the upload of ${name}`} onClick={onCancel} />
      )}
      {status !== "uploading" && onDismiss && (
        <DismissButton label={`Dismiss ${name}`} onClick={onDismiss} />
      )}
    </li>
  );
}
