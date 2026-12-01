"use client";

import { useEffect, useState, useTransition } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { Field } from "@/components/forms/field";
import { FormDialog } from "@/components/forms/form-dialog";
import { SettingsSurface } from "@/components/forms/settings-section";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { UNREACHABLE } from "@/lib/api/refusal";
import type { OrgRole } from "@/lib/api/types";
import { formatNumber } from "@/lib/format";
import { groupPermissions, type PermissionDefinition } from "@/lib/permissions";

import { createRoleAction, deleteRoleAction, renameRoleAction, resetRoleAction } from "./actions";

const FORM_ID = "rename-role-form";
const CREATE_FORM_ID = "create-role-form";

const LEVEL_LABEL: Record<OrgRole["levels"][number], string> = {
  org: "The whole org",
  course: "One course",
  download: "One download",
  community: "One community",
  event: "One event",
};

const schema = z.object({
  name: z.string().trim().min(1, "Give the role a name").max(60),
  description: z.string().trim().max(300),
});

type FormValues = z.infer<typeof schema>;

const createSchema = schema.extend({
  base: z.string().min(1, "Pick the role to start from"),
});

type CreateValues = z.infer<typeof createSchema>;

type RoleChange = { kind: "reset" | "delete"; role: OrgRole };

export function RolesView({
  roles,
  catalogue,
  canWrite,
  canDelete,
}: {
  roles: OrgRole[];
  catalogue: PermissionDefinition[];
  canWrite: boolean;
  canDelete: boolean;
}) {
  const router = useRouter();
  const [renaming, setRenaming] = useState<OrgRole | null>(null);
  const [creating, setCreating] = useState(false);
  const [change, setChange] = useState<RoleChange | null>(null);
  const [pending, startTransition] = useTransition();
  const bases = roles.filter((role) => !role.added && !role.system);

  function confirmChange() {
    if (!change) return;
    const { kind, role } = change;
    startTransition(async () => {
      const failed = kind === "reset" ? "Couldn't reset role" : "Couldn't delete role";
      try {
        const refusal =
          kind === "reset" ? await resetRoleAction(role.key) : await deleteRoleAction(role.key);
        if (refusal) {
          toast.error(failed, { description: refusal.refused });
          return;
        }
        toast.success(kind === "reset" ? "Role reset" : "Role deleted", { description: role.name });
        setChange(null);
        router.refresh();
      } catch (e) {
        unstable_rethrow(e);
        toast.error(failed, { description: UNREACHABLE });
      }
    });
  }

  return (
    <SettingsSurface>
      <section className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold text-ink">Roles</h2>
          <p className="text-sm text-pretty text-ink-3">
            A role is a named set of permissions. It is given on the whole org, or on one course,
            download or community. Renaming a role keeps everyone who holds it.
          </p>
        </div>
        {canWrite && bases.length > 0 ? (
          <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
            Add role
          </Button>
        ) : null}
      </section>
      {roles.map((role) => (
        <RoleSection
          key={role.key}
          role={role}
          catalogue={catalogue}
          onRename={canWrite ? () => setRenaming(role) : undefined}
          onReset={
            canWrite && !role.added && role.customized
              ? () => setChange({ kind: "reset", role })
              : undefined
          }
          onDelete={canDelete && role.added ? () => setChange({ kind: "delete", role }) : undefined}
        />
      ))}
      <RenameRoleDialog role={renaming} onOpenChange={(open) => !open && setRenaming(null)} />
      <CreateRoleDialog open={creating} onOpenChange={setCreating} bases={bases} />
      <ConfirmDialog
        open={change !== null}
        onOpenChange={(open) => {
          if (!open) setChange(null);
        }}
        title={change?.kind === "reset" ? "Reset role?" : "Delete role?"}
        description={
          change?.kind === "reset" ? (
            <>
              <span className="font-medium text-ink">{change.role.name}</span> goes back to its
              original name, description and permissions. Everyone who holds it keeps it.
            </>
          ) : change ? (
            <>
              This permanently deletes{" "}
              <span className="font-medium text-ink">{change.role.name}</span>. A role that anyone
              holds, or that an API key or a pending invite uses, can&apos;t be deleted.
            </>
          ) : null
        }
        confirmLabel={change?.kind === "reset" ? "Reset role" : "Delete role"}
        destructive
        pending={pending}
        onConfirm={confirmChange}
      />
    </SettingsSurface>
  );
}

function RoleSection({
  role,
  catalogue,
  onRename,
  onReset,
  onDelete,
}: {
  role: OrgRole;
  catalogue: PermissionDefinition[];
  onRename?: () => void;
  onReset?: () => void;
  onDelete?: () => void;
}) {
  const groups = groupPermissions(
    catalogue,
    role.permissions.map((key) => ({ key })),
  );
  const holders = `${formatNumber(role.holders)} ${role.holders === 1 ? "holder" : "holders"}`;

  return (
    <section className="flex flex-col gap-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-ink">{role.name}</h3>
            {role.system ? <Badge variant="brand">System role</Badge> : null}
            {role.added ? <Badge variant="outline">Added by the org</Badge> : null}
            {role.team ? <Badge variant="neutral">Team</Badge> : null}
          </div>
          {role.description ? (
            <p className="text-sm text-pretty text-ink-3">{role.description}</p>
          ) : null}
          <p className="text-xs text-ink-4">
            {holders} · Given on{" "}
            {role.levels
              .map((l) => LEVEL_LABEL[l])
              .join(", ")
              .toLowerCase()}
          </p>
        </div>
        {onRename || onReset || onDelete ? (
          <div className="flex shrink-0 items-center gap-2">
            {onRename ? (
              <Button variant="secondary" size="sm" onClick={onRename}>
                Rename
              </Button>
            ) : null}
            {onReset ? (
              <Button variant="ghost" size="sm" onClick={onReset}>
                Reset
              </Button>
            ) : null}
            {onDelete ? (
              <Button variant="destructive" size="sm" onClick={onDelete}>
                Delete
              </Button>
            ) : null}
          </div>
        ) : null}
      </header>

      {groups.length === 0 ? (
        <p className="text-sm text-ink-3">
          Holds no permissions. What a holder opens is decided by the access they&apos;re granted.
        </p>
      ) : (
        <dl className="flex flex-col gap-3">
          {groups.map((group) => (
            <div key={group.group} className="flex flex-col gap-1 sm:flex-row sm:gap-4">
              <dt className="w-32 shrink-0 text-sm font-medium text-ink-2">{group.label}</dt>
              <dd className="flex flex-wrap gap-1.5">
                {group.items.map((item) => (
                  <Badge key={item.key} variant="outline" title={item.definition.description}>
                    {item.definition.label}
                  </Badge>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function RenameRoleDialog({
  role,
  onOpenChange,
}: {
  role: OrgRole | null;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { name: "", description: "" },
  });

  useEffect(() => {
    if (role) reset({ name: role.name, description: role.description });
  }, [role, reset]);

  const onSubmit = handleSubmit((values) => {
    if (!role) return;
    startTransition(async () => {
      try {
        const refusal = await renameRoleAction({ key: role.key, ...values });
        if (refusal) {
          toast.error("Couldn't rename role", { description: refusal.refused });
          return;
        }
        toast.success("Role renamed", { description: values.name });
        onOpenChange(false);
        router.refresh();
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't rename role", { description: UNREACHABLE });
      }
    });
  });

  return (
    <FormDialog
      open={role !== null}
      onOpenChange={onOpenChange}
      title="Rename role"
      description="Everyone who holds this role keeps it. Badges and emails show the new name."
      formId={FORM_ID}
      submitLabel="Save"
      pending={pending}
      submitDisabled={!isDirty}
    >
      <form id={FORM_ID} onSubmit={onSubmit} className="flex flex-col gap-5">
        <Field id="role-name" label="Name" required error={errors.name?.message}>
          <Input id="role-name" aria-invalid={!!errors.name} {...register("name")} />
        </Field>
        <Field id="role-description" label="Description" error={errors.description?.message}>
          <Textarea id="role-description" rows={3} {...register("description")} />
        </Field>
      </form>
    </FormDialog>
  );
}

function CreateRoleDialog({
  open,
  onOpenChange,
  bases,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bases: OrgRole[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    control,
    formState: { errors },
  } = useForm<CreateValues>({
    resolver: zodResolver(createSchema),
    defaultValues: { base: "", name: "", description: "" },
  });

  useEffect(() => {
    if (open) reset({ base: "", name: "", description: "" });
  }, [open, reset]);

  const base = useWatch({ control, name: "base" });

  const onSubmit = handleSubmit((values) => {
    startTransition(async () => {
      try {
        const refusal = await createRoleAction(values);
        if (refusal) {
          toast.error("Couldn't add role", { description: refusal.refused });
          return;
        }
        toast.success("Role added", { description: values.name });
        onOpenChange(false);
        router.refresh();
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't add role", { description: UNREACHABLE });
      }
    });
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add role"
      description="The new role starts with the permissions and levels of the role it starts from."
      formId={CREATE_FORM_ID}
      submitLabel="Add role"
      pending={pending}
    >
      <form id={CREATE_FORM_ID} onSubmit={onSubmit} className="flex flex-col gap-5">
        <Field id="role-base" label="Start from" required error={errors.base?.message}>
          <Select
            value={base || undefined}
            onValueChange={(v) => setValue("base", v, { shouldValidate: true, shouldDirty: true })}
          >
            <SelectTrigger id="role-base" aria-invalid={Boolean(errors.base)}>
              <SelectValue placeholder="Select a role" />
            </SelectTrigger>
            <SelectContent>
              {bases.map((role) => (
                <SelectItem key={role.key} value={role.key}>
                  {role.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field id="new-role-name" label="Name" required error={errors.name?.message}>
          <Input id="new-role-name" aria-invalid={!!errors.name} {...register("name")} />
        </Field>
        <Field id="new-role-description" label="Description" error={errors.description?.message}>
          <Textarea id="new-role-description" rows={3} {...register("description")} />
        </Field>
      </form>
    </FormDialog>
  );
}
