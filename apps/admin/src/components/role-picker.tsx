"use client";

import { useMemo, useState } from "react";

import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { useRemoteOptions } from "@/components/ui/use-remote-options";
import { searchRolesAction } from "@/app/(dashboard)/settings/roles/actions";
import type { OrgRole, RolesQuery } from "@/lib/api/types";

export type PickedRole = Pick<OrgRole, "key" | "name" | "description" | "team">;

type RoleOption = ComboboxOption & { role: PickedRole };

function optionOf(role: PickedRole): RoleOption {
  return { value: role.key, label: role.name, role };
}

export function RolePicker({
  id,
  query,
  value,
  current,
  onChange,
  placeholder = "Select a role",
  className,
  disabled,
  "aria-label": ariaLabel,
  "aria-invalid": ariaInvalid,
}: {
  id?: string;
  query: RolesQuery;
  value: string;
  current?: PickedRole | null;
  onChange: (role: PickedRole) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const known = useMemo(() => (current ? [optionOf(current)] : []), [current]);
  const roles = useRemoteOptions<RoleOption>(
    async (search) => (await searchRolesAction(query, search)).map(optionOf),
    open,
    known,
  );
  const selected = roles.optionFor(value);
  const options =
    selected && !roles.options.some((option) => option.value === value)
      ? [selected, ...roles.options]
      : roles.options;

  return (
    <Combobox
      id={id}
      value={value}
      onValueChange={(key) => {
        const picked = roles.optionFor(key);
        if (picked) onChange(picked.role);
      }}
      options={options}
      placeholder={placeholder}
      searchPlaceholder="Search roles…"
      emptyText="No roles match"
      onSearch={roles.onSearch}
      searching={roles.searching}
      onOpenChange={setOpen}
      className={className}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-invalid={ariaInvalid}
    />
  );
}
