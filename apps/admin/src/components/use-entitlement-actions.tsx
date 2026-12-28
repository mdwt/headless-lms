"use client";

import { useCallback, useState, useTransition } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/confirm-dialog";
import {
  grantEntitlementAction,
  revokeEntitlementAction,
} from "@/app/(dashboard)/entitlements/actions";
import { isRefusal, UNREACHABLE } from "@/lib/api/refusal";
import { reinstatedExpiry } from "@/lib/api/shared";
import type { Entitlement } from "@/lib/api/types";

export interface EntitlementActionTarget {
  id: string;
  orgUserId: string;
  contentId: string | null;
  bundleId: string | null;
  expiresAt: string | null;
}

export function useEntitlementActions(
  applyOptimistic: (patch: { id: string; status: Entitlement["status"] }) => void,
) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [revokeTarget, setRevokeTarget] = useState<{
    target: EntitlementActionTarget;
    message: string;
  } | null>(null);

  const onRevoke = useCallback(
    (target: EntitlementActionTarget, message: string) => setRevokeTarget({ target, message }),
    [],
  );

  const onReinstate = useCallback(
    (target: EntitlementActionTarget) => {
      startTransition(async () => {
        applyOptimistic({ id: target.id, status: "active" });
        try {
          const refusal = await grantEntitlementAction({
            orgUserId: target.orgUserId,
            contentId: target.contentId,
            bundleId: target.bundleId,
            expiresAt: reinstatedExpiry(target.expiresAt, Date.now()),
          });
          if (refusal) {
            toast.error("Couldn't update access", { description: refusal.refused });
            return;
          }
          toast.success("Access reinstated");
          router.refresh();
        } catch (e) {
          unstable_rethrow(e);
          toast.error("Couldn't update access", { description: UNREACHABLE });
        }
      });
    },
    [applyOptimistic, router],
  );

  const confirmRevoke = useCallback(() => {
    if (!revokeTarget) return;
    const { target } = revokeTarget;
    startTransition(async () => {
      applyOptimistic({ id: target.id, status: "revoked" });
      try {
        const revoked = await revokeEntitlementAction({
          orgUserId: target.orgUserId,
          contentId: target.contentId,
          bundleId: target.bundleId,
        });
        if (isRefusal(revoked)) {
          toast.error("Couldn't update access", { description: revoked.refused });
          return;
        }
        toast.success("Access revoked");
        setRevokeTarget(null);
        router.refresh();
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't update access", { description: UNREACHABLE });
      }
    });
  }, [revokeTarget, applyOptimistic, router]);

  const revokeDialog = (
    <ConfirmDialog
      open={!!revokeTarget}
      onOpenChange={(o) => !o && setRevokeTarget(null)}
      title="Revoke access?"
      description={revokeTarget?.message ?? ""}
      confirmLabel="Revoke access"
      destructive
      pending={isPending}
      onConfirm={confirmRevoke}
    />
  );

  return { isPending, onRevoke, onReinstate, revokeDialog };
}
