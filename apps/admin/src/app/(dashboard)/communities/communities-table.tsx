"use client";

import { Suspense, useCallback, useMemo, useOptimistic, useState, useTransition } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { MessagesSquare } from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DataTable, isBlank } from "@/components/data-table/data-table";
import { useDataTable } from "@/components/data-table/use-data-table";
import { UNREACHABLE } from "@/lib/api/refusal";
import { usePermissions } from "@/lib/auth/permissions-context";
import type { Community, ListParams } from "@/lib/api/types";

import { communitiesColumns } from "./communities-columns";
import { CommunityFormDialog } from "./_components/community-form-dialog";
import { deleteCommunityAction, setCommunityPublishedAction } from "./actions";

function sameParams(a: ListParams, b: ListParams): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function CommunitiesTableInner({
  rows,
  total,
  params,
}: {
  rows: Community[];
  total: number;
  params: ListParams;
}) {
  const router = useRouter();
  const permissions = usePermissions();
  const table = useDataTable({ pageSize: params.pageSize, initialSort: params.sort });
  const isStale = !sameParams(table.params, params);

  const [optimisticRows, applyOptimistic] = useOptimistic(
    rows,
    (state: Community[], patch: { id: string; status: Community["status"] }) =>
      state.map((c) => (c.id === patch.id ? { ...c, status: patch.status } : c)),
  );
  const [isPending, startTransition] = useTransition();
  const [creating, setCreating] = useState(false);
  const [toDelete, setToDelete] = useState<Community | null>(null);

  const canCreate = permissions.has("communities:write");

  const open = useCallback(
    (community: Community) => router.push(`/communities/${community.id}`),
    [router],
  );

  const onTogglePublish = useCallback(
    (community: Community) => {
      const next: Community["status"] = community.status === "published" ? "draft" : "published";
      startTransition(async () => {
        applyOptimistic({ id: community.id, status: next });
        try {
          const refusal = await setCommunityPublishedAction(community.id, next);
          if (refusal) {
            toast.error("Couldn't update status", { description: refusal.refused });
            return;
          }
          toast.success(next === "published" ? "Community published" : "Moved to draft");
        } catch (e) {
          unstable_rethrow(e);
          toast.error("Couldn't update status", { description: UNREACHABLE });
        }
      });
    },
    [applyOptimistic],
  );

  const confirmDelete = useCallback(() => {
    if (!toDelete) return;
    const community = toDelete;
    startTransition(async () => {
      try {
        const refusal = await deleteCommunityAction(community.id);
        if (refusal) {
          toast.error("Couldn't delete community", { description: refusal.refused });
          return;
        }
        toast.success("Community deleted");
        setToDelete(null);
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't delete community", { description: UNREACHABLE });
      }
    });
  }, [toDelete]);

  const columns = useMemo(
    () => communitiesColumns({ permissions, onView: open, onTogglePublish, onDelete: setToDelete }),
    [permissions, open, onTogglePublish],
  );

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Communities"
        subtitle={
          isBlank(total, table)
            ? undefined
            : `${total} ${total === 1 ? "community" : "communities"}`
        }
        actions={
          canCreate && !isBlank(total, table) ? (
            <Button variant="primary" onClick={() => setCreating(true)}>
              New community
            </Button>
          ) : undefined
        }
      />

      <DataTable<Community>
        columns={columns}
        rows={optimisticRows}
        total={total}
        state={table}
        isLoading={false}
        isFetching={isStale || isPending}
        isError={false}
        refetch={() => router.refresh()}
        getRowId={(c) => c.id}
        searchPlaceholder="Search communities…"
        onRowClick={open}
        facets={[
          {
            columnId: "status",
            title: "Status",
            options: [
              { label: "Draft", value: "draft" },
              { label: "Published", value: "published" },
            ],
          },
        ]}
        emptyIcon={<MessagesSquare />}
        emptyTitle="No communities yet"
        emptyDescription={
          canCreate
            ? "Create a community, then add the spaces members post in."
            : permissions.anywhere("communities:read")
              ? "There are no communities yet."
              : "You moderate a community while you're a member of it. Once you have access, it shows up here."
        }
        emptyAction={
          canCreate ? (
            <Button variant="primary" onClick={() => setCreating(true)}>
              New community
            </Button>
          ) : undefined
        }
      />

      <CommunityFormDialog open={creating} onOpenChange={setCreating} />

      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(o) => {
          if (!o) setToDelete(null);
        }}
        title="Delete community?"
        description={
          toDelete ? (
            <>
              This permanently deletes{" "}
              <span className="font-medium text-ink">{toDelete.title}</span>, its spaces, and
              everything members posted in them. Everyone with access to it, directly or through a
              bundle, loses it. This can&apos;t be undone.
            </>
          ) : null
        }
        confirmLabel="Delete community"
        destructive
        pending={isPending}
        onConfirm={confirmDelete}
      />
    </div>
  );
}

export function CommunitiesTable(props: { rows: Community[]; total: number; params: ListParams }) {
  return (
    <Suspense fallback={null}>
      <CommunitiesTableInner {...props} />
    </Suspense>
  );
}
