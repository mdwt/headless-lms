"use client";

import { Suspense, useMemo, useOptimistic, useState } from "react";
import { useRouter } from "next/navigation";

import { PageHeader } from "@/components/page-header";
import { useEntitlementActions } from "@/components/use-entitlement-actions";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/data-table/data-table";
import { useDataTable } from "@/components/data-table/use-data-table";
import type { Entitlement, ListParams } from "@/lib/api/types";

import { entitlementColumns } from "./entitlements-columns";
import { personLines } from "@/lib/format";
import { GrantAccessDialog } from "./_components/grant-access-dialog";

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

  const [grantOpen, setGrantOpen] = useState(false);

  const { isPending, onRevoke, onReinstate, revokeDialog } = useEntitlementActions(applyOptimistic);

  const columns = useMemo(
    () =>
      entitlementColumns(
        (e) =>
          onRevoke(
            e,
            `${personLines(e, "This student").name} will immediately lose access to ${e.target.title}. You can reinstate it later.`,
          ),
        onReinstate,
      ).filter((c) => canGrant || c.id !== "actions"),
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

      {revokeDialog}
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
