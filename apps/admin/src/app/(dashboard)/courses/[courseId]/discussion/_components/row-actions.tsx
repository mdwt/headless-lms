"use client";

import { unstable_rethrow } from "next/navigation";
import { useState, useTransition } from "react";
import { Check, CornerUpLeft, MoreHorizontal, RotateCcw, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import type { Refusal } from "@/lib/api/refusal";
import { UNREACHABLE } from "@/lib/api/refusal";
import type { CommentStatus } from "@/lib/api/types";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  approveCommentAction,
  dismissCommentFlagsAction,
  removeCommentAction,
  replyToCommentAction,
  restoreCommentAction,
} from "../actions";

/** Everything on a row that mutates: moderation buttons, the overflow menu and
 *  the inline reply composer. Pending state is this row's own. */
export function RowActions({
  id,
  activityId,
  replyTo,
  status,
  flagged,
}: {
  id: string;
  activityId: string | null;
  replyTo: string;
  status: CommentStatus;
  flagged: boolean;
}) {
  const [replying, setReplying] = useState(false);
  const [isPending, startTransition] = useTransition();
  const removed = status === "removed";
  const canReply = status === "published" && activityId !== null;

  function run(label: string, action: () => Promise<Refusal | null>, done?: () => void) {
    startTransition(async () => {
      try {
        const refusal = await action();
        if (refusal) {
          toast.error("Could not complete", { description: refusal.refused });
          return;
        }
        done?.();
        toast.success(label);
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Could not complete", { description: UNREACHABLE });
      }
    });
  }

  const approve = () => run("Approved", () => approveCommentAction(id));
  const remove = () => run("Removed", () => removeCommentAction(id));
  const restore = () => run("Restored", () => restoreCommentAction(id));
  const dismiss = () => run("Reports dismissed", () => dismissCommentFlagsAction(id));

  return (
    <>
      {replying && activityId !== null && (
        <ReplyBox
          pending={isPending}
          onCancel={() => setReplying(false)}
          onSubmit={(body) =>
            run(
              "Reply posted",
              () => replyToCommentAction(activityId, replyTo, body),
              () => setReplying(false),
            )
          }
        />
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {status === "pending" && (
          <Button size="sm" variant="primary" disabled={isPending} onClick={approve}>
            <Check />
            Approve
          </Button>
        )}
        {canReply && (
          <Button
            size="sm"
            variant="ghost"
            disabled={isPending}
            onClick={() => setReplying((v) => !v)}
          >
            <CornerUpLeft />
            Reply
          </Button>
        )}
        {removed ? (
          <Button size="sm" variant="ghost" disabled={isPending} onClick={restore}>
            <RotateCcw />
            Restore
          </Button>
        ) : (
          <Button size="sm" variant="destructive" disabled={isPending} onClick={remove}>
            <Trash2 />
            Remove
          </Button>
        )}
        {flagged && (
          <Button size="sm" variant="ghost" disabled={isPending} onClick={dismiss}>
            <X />
            Dismiss reports
          </Button>
        )}

        <div className="ml-auto">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon-sm"
                variant="ghost"
                className="opacity-0 transition-opacity group-hover:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100"
              >
                <MoreHorizontal />
                <span className="sr-only">More actions</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-44">
              {canReply && (
                <DropdownMenuItem onSelect={() => setReplying(true)}>
                  <CornerUpLeft />
                  Reply
                </DropdownMenuItem>
              )}
              {status === "pending" && (
                <DropdownMenuItem onSelect={approve}>
                  <Check />
                  Publish
                </DropdownMenuItem>
              )}
              {flagged && (
                <DropdownMenuItem onSelect={dismiss}>
                  <X />
                  Dismiss reports
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              {removed ? (
                <DropdownMenuItem onSelect={restore}>
                  <RotateCcw />
                  Restore
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem variant="danger" onSelect={remove}>
                  <Trash2 />
                  Remove
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </>
  );
}

/** Reply as the moderator, inline under the comment being answered. */
function ReplyBox({
  pending,
  onSubmit,
  onCancel,
}: {
  pending: boolean;
  onSubmit: (body: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState("");
  const trimmed = value.trim();

  return (
    <div className="flex flex-col gap-2">
      <Textarea
        autoFocus
        rows={3}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Reply as a moderator"
      />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
        <Button
          size="sm"
          variant="primary"
          disabled={pending || !trimmed}
          onClick={() => onSubmit(trimmed)}
        >
          Post reply
        </Button>
      </div>
    </div>
  );
}
