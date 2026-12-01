"use client";

import { Suspense, useEffect, useMemo, useState, useTransition } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { UserCog } from "lucide-react";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { DataTable } from "@/components/data-table/data-table";
import { RowActions } from "@/components/data-table/row-actions";
import { useDataTable } from "@/components/data-table/use-data-table";
import { FormDialog } from "@/components/forms/form-dialog";
import { Field } from "@/components/forms/field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useRemoteOptions } from "@/components/ui/use-remote-options";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { isRefusal, UNREACHABLE } from "@/lib/api/refusal";
import type { ContentType, ListParams, OrgRole } from "@/lib/api/types";

import {
  assignRoleAction,
  searchPeopleAction,
  unassignRoleAction,
} from "@/app/(dashboard)/settings/team/actions";

const FORM_ID = "give-item-role-form";

export type ItemRoleRow = {
  orgUserId: string;
  name: string;
  email: string | null;
  roleKey: string;
  roleName: string;
};

const schema = z.object({
  orgUserId: z.string().min(1, "Select a person"),
  roleKey: z.string().min(1, "Select a role"),
});

type FormValues = z.infer<typeof schema>;

function sameParams(a: ListParams, b: ListParams): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function columnsFor(
  canWrite: boolean,
  nonMembers: Set<string> | null,
  onRemove: (row: ItemRoleRow) => void,
): ColumnDef<ItemRoleRow, unknown>[] {
  return [
    {
      id: "name",
      header: "Person",
      enableSorting: false,
      enableHiding: false,
      cell: ({ row }) => (
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-medium text-ink">{row.original.name}</span>
          {row.original.email ? (
            <span className="truncate text-xs text-ink-3">{row.original.email}</span>
          ) : null}
        </div>
      ),
    },
    {
      id: "role",
      header: "Role",
      enableSorting: false,
      cell: ({ row }) => (
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="neutral">{row.original.roleName}</Badge>
          {nonMembers?.has(row.original.orgUserId) ? (
            <Badge variant="warning">Not a member yet</Badge>
          ) : null}
        </div>
      ),
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      enableSorting: false,
      enableHiding: false,
      cell: ({ row }) =>
        canWrite ? (
          <div className="flex justify-end">
            <RowActions label={`Actions for ${row.original.name}`}>
              <DropdownMenuItem variant="danger" onSelect={() => onRemove(row.original)}>
                Remove role
              </DropdownMenuItem>
            </RowActions>
          </div>
        ) : null,
    },
  ];
}

interface ItemRolesPanelProps {
  contentId: string;
  contentType: ContentType;
  contentNoun: string;
  rows: ItemRoleRow[];
  total: number;
  params: ListParams;
  roles: OrgRole[];
  canWrite: boolean;
  memberIds?: string[] | null;
}

function ItemRolesPanelInner({
  contentId,
  contentType,
  contentNoun,
  rows,
  total,
  params,
  roles,
  canWrite,
  memberIds,
}: ItemRolesPanelProps) {
  const router = useRouter();
  const table = useDataTable({ pageSize: params.pageSize, initialSort: params.sort });
  const [giving, setGiving] = useState(false);
  const [removing, setRemoving] = useState<ItemRoleRow | null>(null);
  const [pending, startTransition] = useTransition();
  const community = contentType === "community";
  const nonMembers = useMemo(() => {
    if (!community || !memberIds) return null;
    const members = new Set(memberIds);
    return new Set(rows.filter((row) => !members.has(row.orgUserId)).map((row) => row.orgUserId));
  }, [community, memberIds, rows]);
  const columns = useMemo(
    () => columnsFor(canWrite, nonMembers, setRemoving),
    [canWrite, nonMembers],
  );
  const offered = roles.filter((r) => r.givable && r.levels.includes(contentType));
  const canGive = canWrite && offered.length > 0;

  function onRemove(row: ItemRoleRow) {
    startTransition(async () => {
      try {
        const refusal = await unassignRoleAction(row.orgUserId, contentId);
        if (refusal) {
          toast.error("Couldn't remove role", { description: refusal.refused });
          return;
        }
        toast.success("Role removed", { description: row.name });
        setRemoving(null);
        router.refresh();
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't remove role", { description: UNREACHABLE });
      }
    });
  }

  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-1">
          <h2 className="text-base font-semibold tracking-tight text-ink">
            People with roles here
          </h2>
          <p className="text-sm text-pretty text-ink-3">
            {`A role given on this ${contentNoun} applies to it alone, on top of the person's org role.`}
          </p>
        </div>
        {canGive ? (
          <Button variant="primary" size="sm" onClick={() => setGiving(true)}>
            Give a role
          </Button>
        ) : null}
      </div>

      <DataTable<ItemRoleRow>
        columns={columns}
        rows={rows}
        total={total}
        state={table}
        isLoading={false}
        isFetching={!sameParams(table.params, params) || pending}
        isError={false}
        refetch={() => router.refresh()}
        getRowId={(row) => row.orgUserId}
        searchable={false}
        emptyIcon={<UserCog />}
        emptyTitle="No roles given here"
        emptyDescription={`People given a role on this ${contentNoun} will appear here.`}
      />

      {canGive ? (
        <GiveRoleDialog
          open={giving}
          onOpenChange={setGiving}
          contentId={contentId}
          contentNoun={contentNoun}
          community={community}
          roles={offered}
        />
      ) : null}

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title="Remove role?"
        description={
          removing
            ? `${removing.name} loses the ${removing.roleName} role on this ${contentNoun}. Their org role stays as it is.`
            : ""
        }
        confirmLabel="Remove role"
        pending={pending}
        onConfirm={() => removing && onRemove(removing)}
      />
    </section>
  );
}

export function ItemRolesPanel(props: ItemRolesPanelProps) {
  return (
    <Suspense fallback={null}>
      <ItemRolesPanelInner {...props} />
    </Suspense>
  );
}

function GiveRoleDialog({
  open,
  onOpenChange,
  contentId,
  contentNoun,
  community,
  roles,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contentId: string;
  contentNoun: string;
  community: boolean;
  roles: OrgRole[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const defaults: FormValues = { orgUserId: "", roleKey: roles[0]?.key ?? "" };

  const {
    control,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: defaults });

  useEffect(() => {
    if (open) reset({ orgUserId: "", roleKey: roles[0]?.key ?? "" });
  }, [open, reset, roles]);

  const people = useRemoteOptions(async (search) => {
    const found = await searchPeopleAction(search);
    return isRefusal(found)
      ? found
      : found.map((p) => ({
          value: p.id,
          label: p.name,
          description: p.email ?? undefined,
        }));
  }, open);

  const onSubmit = handleSubmit((values) => {
    startTransition(async () => {
      try {
        const refusal = await assignRoleAction({ ...values, contentId });
        if (refusal) {
          toast.error("Couldn't give role", { description: refusal.refused });
          return;
        }
        const name = people.optionFor(values.orgUserId)?.label;
        const description = community
          ? "A community role applies while they're a member of the community."
          : name;
        toast.success("Role given", { description });
        onOpenChange(false);
        router.refresh();
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't give role", { description: UNREACHABLE });
      }
    });
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Give a role"
      description={`Give someone a role on this ${contentNoun}. It replaces any role they already hold here.`}
      formId={FORM_ID}
      submitLabel="Give role"
      pending={pending}
    >
      <form id={FORM_ID} onSubmit={onSubmit} className="flex flex-col gap-5">
        <Controller
          control={control}
          name="orgUserId"
          render={({ field }) => (
            <Field id="item-role-person" label="Person" required error={errors.orgUserId?.message}>
              <Combobox
                id="item-role-person"
                value={field.value}
                onValueChange={field.onChange}
                options={people.options}
                onSearch={people.onSearch}
                searching={people.searching}
                placeholder="Select a person"
                searchPlaceholder="Search by name or email…"
                emptyText="No people match"
                aria-invalid={!!errors.orgUserId}
              />
            </Field>
          )}
        />
        <Controller
          control={control}
          name="roleKey"
          render={({ field }) => (
            <Field
              id="item-role-role"
              label="Role"
              required
              error={errors.roleKey?.message}
              hint={roles.find((r) => r.key === field.value)?.description || undefined}
            >
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id="item-role-role" aria-invalid={!!errors.roleKey}>
                  <SelectValue placeholder="Select a role" />
                </SelectTrigger>
                <SelectContent>
                  {roles.map((r) => (
                    <SelectItem key={r.key} value={r.key}>
                      {r.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
        />
      </form>
    </FormDialog>
  );
}
