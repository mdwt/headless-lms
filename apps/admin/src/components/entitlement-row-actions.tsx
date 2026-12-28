"use client";

import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { RowActions } from "@/components/data-table/row-actions";
import type { Entitlement } from "@/lib/api/types";

export function EntitlementRowActions({
  status,
  onRevoke,
  onReinstate,
}: {
  status: Entitlement["status"];
  onRevoke: () => void;
  onReinstate: () => void;
}) {
  return (
    <div className="flex justify-end">
      <RowActions>
        {status === "active" ? (
          <DropdownMenuItem variant="danger" onSelect={onRevoke}>
            Revoke access
          </DropdownMenuItem>
        ) : null}
        {status === "active" ? null : (
          <DropdownMenuItem onSelect={onReinstate}>Reinstate access</DropdownMenuItem>
        )}
      </RowActions>
    </div>
  );
}
