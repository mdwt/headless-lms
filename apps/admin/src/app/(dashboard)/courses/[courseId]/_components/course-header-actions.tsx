"use client";

import { useState, useTransition } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { RowActions } from "@/components/data-table/row-actions";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { isRefusal, UNREACHABLE } from "@/lib/api/refusal";
import { usePermissions } from "@/lib/auth/permissions-context";
import type { Course } from "@/lib/api/types";

import { deleteCourseAndRedirectAction } from "../../actions";
import { copyNotice } from "../_lib/copy-activity-files";
import { duplicateCourseAction, setCoursePublishedAction } from "../actions";

export function CourseHeaderActions({
  courseId,
  title,
  status,
}: {
  courseId: string;
  title: string;
  status: Course["status"];
}) {
  const permissions = usePermissions();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const canPublish = permissions.has("courses:write", courseId);
  const canDuplicate = permissions.has("courses:write");
  const canDelete = permissions.has("courses:delete", courseId);
  if (!canPublish && !canDuplicate && !canDelete) return null;

  function onTogglePublish() {
    const next: Course["status"] = status === "published" ? "draft" : "published";
    startTransition(async () => {
      try {
        const saved = await setCoursePublishedAction(courseId, next);
        if (isRefusal(saved)) {
          toast.error("Couldn't update status", { description: saved.refused });
          router.refresh();
          return;
        }
        toast.success(next === "published" ? "Course published" : "Moved to draft");
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't update status", { description: UNREACHABLE });
        router.refresh();
      }
    });
  }

  function onDuplicate() {
    startTransition(async () => {
      try {
        const copy = await duplicateCourseAction(courseId);
        if (isRefusal(copy)) {
          toast.error("Couldn't duplicate course", { description: copy.refused });
          return;
        }
        const notice = copyNotice(copy.incompleteLessons);
        if (notice) {
          toast.warning("Course duplicated without some videos", {
            description: notice,
            duration: Infinity,
            closeButton: true,
          });
        } else {
          toast.success("Course duplicated");
        }
        router.push(`/courses/${copy.course.id}/content`);
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't duplicate course", { description: UNREACHABLE });
      }
    });
  }

  function onConfirmDelete() {
    startTransition(async () => {
      try {
        const refusal = await deleteCourseAndRedirectAction(courseId);
        if (refusal) {
          toast.error("Couldn't delete course", { description: refusal.refused });
        }
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't delete course", { description: UNREACHABLE });
      }
    });
  }

  return (
    <div className="flex shrink-0 items-center gap-2">
      <RowActions label="Course actions">
        {canPublish && (
          <DropdownMenuItem onClick={onTogglePublish} disabled={isPending}>
            {status === "published" ? "Unpublish" : "Publish"}
          </DropdownMenuItem>
        )}
        {canDuplicate && (
          <DropdownMenuItem onClick={onDuplicate} disabled={isPending}>
            Duplicate
          </DropdownMenuItem>
        )}
        {canDelete && (
          <>
            {(canPublish || canDuplicate) && <DropdownMenuSeparator />}
            <DropdownMenuItem variant="danger" onClick={() => setConfirmingDelete(true)}>
              Delete
            </DropdownMenuItem>
          </>
        )}
      </RowActions>

      <ConfirmDialog
        open={confirmingDelete}
        onOpenChange={setConfirmingDelete}
        title="Delete course?"
        description={
          <>
            This permanently deletes <span className="font-medium text-ink">{title}</span>, along
            with its modules and lessons. Everyone with access to it, directly or through a bundle,
            loses it. This can&apos;t be undone.
          </>
        }
        confirmLabel="Delete course"
        destructive
        pending={isPending}
        onConfirm={onConfirmDelete}
      />
    </div>
  );
}
