"use client";

import { Suspense, useCallback, useMemo, useOptimistic, useState, useTransition } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/data-table/data-table";
import { useDataTable } from "@/components/data-table/use-data-table";
import { isRefusal, UNREACHABLE } from "@/lib/api/refusal";
import type { Entitlement, ListParams } from "@/lib/api/types";

import { entitlementColumns } from "./entitlements-columns";
import { personLines } from "@/lib/format";
import { GrantAccessDialog } from "./_components/grant-access-dialog";
import { grantEntitlementAction, revokeEntitlementAction } from "./actions";

/** Deep-equal on the small, JSON-safe `ListParams` shape (both sides built by
 *  the same `parseListParams`, so key order is stable). */
function sameParams(a: ListParams, b: ListParams): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

// Entitlements table (client): rows come in as props; edits go through server actions.
function EntitlementsTableInner({
  rows,
  total,
  params,
  canGrant,
}: {
  rows: Entitlement[];
  total: number;
  params: ListParams;
  canGrant: boolean;
}) {
  const router = useRouter();

  const table = useDataTable({ pageSize: params.pageSize, initialSort: params.sort });

  // Navigation in flight: URL is ahead of the rows the server rendered.
  const isStale = !sameParams(table.params, params);

  // Optimistic status flips. Base resets to `rows` whenever the RSC re-renders,
  // so the optimistic value is discarded once the real (revalidated) row lands.
  const [optimisticRows, applyOptimistic] = useOptimistic(
    rows,
    (state: Entitlement[], patch: { id: string; status: Entitlement["status"] }) =>
      state.map((e) => (e.id === patch.id ? { ...e, status: patch.status } : e)),
  );

  const [isPending, startTransition] = useTransition();

  const [grantOpen, setGrantOpen] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<Entitlement | null>(null);

  const onRevoke = useCallback((e: Entitlement) => setRevokeTarget(e), []);

  const onReinstate = useCallback(
    (e: Entitlement) => {
      startTransition(async () => {
        applyOptimistic({ id: e.id, status: "active" });
        try {
          const refusal = await grantEntitlementAction({
            orgUserId: e.orgUserId,
            contentId: e.contentId,
            bundleId: e.bundleId,
            expiresAt: e.expiresAt,
          });
          if (refusal) {
            toast.error("Couldn't update access", { description: refusal.refused });
            return;
          }
          toast.success("Access reinstated");
        } catch (e) {
          unstable_rethrow(e);
          toast.error("Couldn't update access", { description: UNREACHABLE });
        }
      });
    },
    [applyOptimistic],
  );

  const confirmRevoke = useCallback(() => {
    if (!revokeTarget) return;
    const target = revokeTarget;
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
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't update access", { description: UNREACHABLE });
      }
    });
  }, [revokeTarget, applyOptimistic]);

  const columns = useMemo(
    () => entitlementColumns(onRevoke, onReinstate).filter((c) => canGrant || c.id !== "actions"),
    [onRevoke, onReinstate, canGrant],
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Entitlements" />

      <DataTable<Entitlement>
        columns={columns}
        rows={optimisticRows}
        total={total}
        state={table}
        isLoading={false}
        isFetching={isStale || isPending}
        isError={false}
        refetch={() => router.refresh()}
        getRowId={(r) => r.id}
        searchPlaceholder="Search entitlements…"
        facets={[
          {
            columnId: "status",
            title: "Status",
            options: [
              { label: "Active", value: "active" },
              { label: "Expired", value: "expired" },
              { label: "Revoked", value: "revoked" },
            ],
          },
          {
            columnId: "source",
            title: "Source",
            options: [
              { label: "Manual", value: "manual" },
              { label: "Import", value: "import" },
              { label: "Registered", value: "self" },
              { label: "Automation", value: "automation" },
            ],
          },
          {
            columnId: "expiresAt",
            title: "Expiry",
            options: [{ label: "Within 14 days", value: "soon" }],
          },
        ]}
        toolbarActions={
          canGrant ? (
            <Button variant="primary" size="sm" onClick={() => setGrantOpen(true)}>
              Grant access
            </Button>
          ) : undefined
        }
        emptyTitle="No entitlements yet"
        emptyDescription="Grant a student access to a course to see it here."
        emptyAction={
          canGrant ? (
            <Button variant="primary" onClick={() => setGrantOpen(true)}>
              Grant access
            </Button>
          ) : undefined
        }
      />

      <GrantAccessDialog open={grantOpen} onOpenChange={setGrantOpen} />

      <ConfirmDialog
        open={!!revokeTarget}
        onOpenChange={(o) => !o && setRevokeTarget(null)}
        title="Revoke access?"
        description={
          revokeTarget
            ? `${personLines(revokeTarget, "This student").name} will immediately lose access to ${revokeTarget.target.title}. You can reinstate it later.`
            : ""
        }
        confirmLabel="Revoke access"
        destructive
        pending={isPending}
        onConfirm={confirmRevoke}
      />
    </div>
  );
}

export function EntitlementsTable(props: {
  rows: Entitlement[];
  total: number;
  params: ListParams;
  canGrant: boolean;
}) {
  // `useDataTable` reads `useSearchParams()`, which requires a Suspense boundary.
  return (
    <Suspense fallback={null}>
      <EntitlementsTableInner {...props} />
    </Suspense>
  );
}
