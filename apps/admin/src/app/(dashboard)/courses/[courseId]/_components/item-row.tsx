"use client";

import { unstable_rethrow } from "next/navigation";
import { useState, useTransition } from "react";
import Link from "@/components/ui/link";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Eye,
  EyeOff,
  FileText,
  GripVertical,
  MoveRight,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";

import { toast } from "sonner";

import { RowActions } from "@/components/data-table/row-actions";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { isRefusal, UNREACHABLE } from "@/lib/api/refusal";
import type { ActivityNode, ModuleTree } from "@/lib/api/types";
import { cn } from "@/lib/utils";

import { deleteActivityAction, setActivityPublishedAction } from "../actions";

function ActivityIcon() {
  return (
    <span className="grid size-7 shrink-0 place-items-center rounded-md bg-surface-2 text-ink-3">
      <FileText className="size-4" />
    </span>
  );
}

export function ItemRow({
  item,
  courseId,
  canEdit,
  moduleId,
  modules,
  onMove,
}: {
  item: ActivityNode;
  courseId: string;
  canEdit: boolean;
  moduleId: string;
  modules: ModuleTree[];
  onMove: (activityId: string, moduleId: string) => void;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
    disabled: !canEdit,
    data: { type: "item" },
  });
  const otherModules = modules.filter((m) => m.id !== moduleId);

  const published = item.published;
  const title = item.title ?? "Untitled activity";

  function onTogglePublish() {
    const next = !published;
    startTransition(async () => {
      try {
        const refusal = await setActivityPublishedAction(item.id, next);
        if (refusal) {
          toast.error("Couldn't change the activity", { description: refusal.refused });
          return;
        }
        toast.success(next ? "Activity published" : "Moved to draft");
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Something went wrong", { description: UNREACHABLE });
      }
    });
  }

  function confirmDelete() {
    startTransition(async () => {
      try {
        const modules = await deleteActivityAction(item.id);
        if (isRefusal(modules)) {
          toast.error("Something went wrong", { description: modules.refused });
          return;
        }
        toast.success("Activity deleted");
        setConfirmOpen(false);
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Something went wrong", { description: UNREACHABLE });
      }
    });
  }

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "group flex items-center gap-3 rounded-md border border-transparent bg-surface px-2 py-2 transition-colors hover:border-line hover:bg-surface-2",
        isDragging && "relative z-10 border-line bg-surface-2 shadow-sm",
      )}
    >
      {canEdit ? (
        <button
          type="button"
          aria-label="Reorder item"
          className="grid size-7 shrink-0 cursor-grab pointer-coarse:size-11 touch-none place-items-center rounded-md text-ink-4 outline-none transition-colors hover:bg-hover hover:text-ink-2 focus-visible:ring-2 focus-visible:ring-ring/40 active:cursor-grabbing"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-4" />
        </button>
      ) : (
        <span className="w-7 shrink-0" aria-hidden />
      )}

      <ActivityIcon />

      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm font-medium text-ink">{title}</span>
        <div className="flex items-center gap-1.5 text-xs text-ink-4">
          <span>{published ? "Published" : "Draft"}</span>
        </div>
      </div>

      {canEdit ? (
        <RowActions label="Item actions">
          <DropdownMenuItem asChild>
            <Link href={`/courses/${courseId}/content/${item.id}`}>
              <FileText className="size-4" />
              Edit content
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href={`/courses/${courseId}/content/${item.id}?panel=settings`}>
              <SlidersHorizontal className="size-4" />
              Settings
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onTogglePublish} disabled={isPending}>
            {published ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            {published ? "Unpublish" : "Publish"}
          </DropdownMenuItem>
          {otherModules.length > 0 ? (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <MoveRight className="mr-2 size-4" />
                Move to module
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {otherModules.map((m) => (
                  <DropdownMenuItem key={m.id} onClick={() => onMove(item.id, m.id)}>
                    {m.title}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="danger" onClick={() => setConfirmOpen(true)}>
            <Trash2 className="size-4" />
            Delete
          </DropdownMenuItem>
        </RowActions>
      ) : null}

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Delete activity"
        description={
          <>
            Delete <span className="font-medium text-ink">{title}</span>? This can&apos;t be undone.
          </>
        }
        confirmLabel="Delete activity"
        pending={isPending}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
