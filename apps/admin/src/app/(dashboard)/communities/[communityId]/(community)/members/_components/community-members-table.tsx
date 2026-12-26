"use client";

import { Suspense, useMemo } from "react";
import { useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";

import { DataTable } from "@/components/data-table/data-table";
import { useDataTable } from "@/components/data-table/use-data-table";
import { GrantAccessButton } from "@/components/grant-access-button";
import { NameAvatar } from "@/components/ui/avatar";
import { RoleBadge } from "@/components/status-badge";
import { personLines } from "@/lib/format";
import type { CommunityMember, CommunityMemberContact, ListParams } from "@/lib/api/types";

type MemberRow = CommunityMember | CommunityMemberContact;

const columns: ColumnDef<MemberRow, unknown>[] = [
  {
    id: "name",
    header: "Person",
    enableSorting: false,
    enableHiding: false,
    cell: ({ row }) => {
      const member = row.original;
      const person = personLines(member, "Member");
      return (
        <div className="flex min-w-0 items-center gap-3">
          <NameAvatar name={person.name} image={member.image} className="size-8" />
          <div className="flex min-w-0 flex-col">
            <span className="truncate font-medium text-ink">{person.name}</span>
            {person.email ? <span className="truncate text-ink-4">{person.email}</span> : null}
          </div>
        </div>
      );
    },
  },
  {
    id: "role",
    header: "Role",
    enableSorting: false,
    cell: ({ row }) =>
      row.original.team && row.original.roleName ? (
        <RoleBadge name={row.original.roleName} team />
      ) : (
        <span className="text-ink-4">Member</span>
      ),
  },
];

function sameParams(a: ListParams, b: ListParams): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function CommunityMembersTableInner({
  communityId,
  draft,
  rows,
  total,
  params,
  canGrant,
  showsEmail,
}: {
  communityId: string;
  draft: boolean;
  rows: MemberRow[];
  total: number;
  params: ListParams;
  canGrant: boolean;
  showsEmail: boolean;
}) {
  const router = useRouter();
  const table = useDataTable({ pageSize: params.pageSize, initialSort: params.sort });
  const memoColumns = useMemo(() => columns, []);

  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-pretty text-ink-3">
          Everyone who holds this community, on its own or in a bundle, and the team who can read
          it.
        </p>
        {canGrant && (
          <GrantAccessButton
            contentId={communityId}
            contentNoun="community"
            draft={draft}
            variant="secondary"
          />
        )}
      </div>
      <DataTable<MemberRow>
        columns={memoColumns}
        rows={rows}
        total={total}
        state={table}
        isLoading={false}
        isFetching={!sameParams(table.params, params)}
        isError={false}
        refetch={() => router.refresh()}
        getRowId={(m) => m.orgUserId}
        searchPlaceholder={showsEmail ? "Search by name or email…" : "Search by name…"}
        emptyTitle="No members yet"
        emptyDescription="People appear here once they're granted the community, on its own or in a bundle."
      />
    </section>
  );
}

export function CommunityMembersTable(props: {
  communityId: string;
  draft: boolean;
  rows: MemberRow[];
  total: number;
  params: ListParams;
  canGrant: boolean;
  showsEmail: boolean;
}) {
  return (
    <Suspense fallback={null}>
      <CommunityMembersTableInner {...props} />
    </Suspense>
  );
}
