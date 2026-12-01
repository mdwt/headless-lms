"use client";

import { useState, useTransition } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { RowActions } from "@/components/data-table/row-actions";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { isRefusal, UNREACHABLE } from "@/lib/api/refusal";
import type { Webhook } from "@/lib/api/types";

import { deleteWebhookAction, updateWebhookAction } from "../../actions";

export function WebhookHeaderActions({ webhook }: { webhook: Webhook }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  function onToggleEnabled() {
    const enabled = !webhook.enabled;
    startTransition(async () => {
      try {
        const saved = await updateWebhookAction(webhook.id, { enabled });
        if (isRefusal(saved)) {
          toast.error("Couldn't update webhook", { description: saved.refused });
          return;
        }
        toast.success(enabled ? "Webhook enabled" : "Webhook disabled");
        router.refresh();
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't update webhook", { description: UNREACHABLE });
      }
    });
  }

  function onConfirmDelete() {
    startTransition(async () => {
      try {
        const refusal = await deleteWebhookAction(webhook.id);
        if (refusal) {
          toast.error("Couldn't delete webhook", { description: refusal.refused });
          return;
        }
        toast.success("Webhook deleted");
        router.push("/automations/webhooks");
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't delete webhook", { description: UNREACHABLE });
      }
    });
  }

  return (
    <div className="flex shrink-0 items-center gap-2">
      <RowActions label="Webhook actions">
        <DropdownMenuItem onClick={onToggleEnabled} disabled={isPending}>
          {webhook.enabled ? "Disable" : "Enable"}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="danger" onClick={() => setConfirmingDelete(true)}>
          Delete
        </DropdownMenuItem>
      </RowActions>

      <ConfirmDialog
        open={confirmingDelete}
        onOpenChange={setConfirmingDelete}
        title="Delete webhook?"
        description={
          <>
            Events will stop being sent to{" "}
            <span className="font-medium break-all text-ink">{webhook.url}</span> and its signing
            secret is destroyed. Past deliveries are kept for auditing.
          </>
        }
        confirmLabel="Delete webhook"
        destructive
        pending={isPending}
        onConfirm={onConfirmDelete}
      />
    </div>
  );
}
