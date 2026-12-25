"use client";

import type { ColumnDef } from "@tanstack/react-table";

import { NameAvatar } from "@/components/ui/avatar";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { ItemRoleBadges, MemberStatusBadge, RoleBadge } from "@/components/status-badge";
import { ColumnHeader } from "@/components/data-table/column-header";
import { RowActions } from "@/components/data-table/row-actions";
import { fullName, personLines, relativeTime } from "@/lib/format";
import { inviteState } from "@/lib/invite-state";
import type { OrgRole, Person } from "@/lib/api/types";

function RoleCell({
  member,
  editable,
  roles,
  team,
  onChange,
}: {
  member: Person;
  editable: boolean;
  roles: OrgRole[];
  team: boolean;
  onChange: (member: Person, roleKey: string) => void;
}) {
  if (!editable || roles.length === 0) {
    return <RoleBadge name={member.orgRole.name} isOwner={member.isOwner} team={team} />;
  }

  return (
    <Select value={member.orgRole.key} onValueChange={(roleKey) => onChange(member, roleKey)}>
      <SelectTrigger
        size="sm"
        className="w-[11rem]"
        aria-label={`Change org role for ${fullName(member)}`}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {roles.map((r) => (
          <SelectItem key={r.key} value={r.key}>
            {r.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function memberColumns({
  canSetRole,
  canInvite,
  canRemove,
  currentUserEmail,
  roles,
  teamRoleKeys,
  onRemove,
  onChangeRole,
  onResend,
  onCancelInvite,
  onInviteAgain,
}: {
  canSetRole: boolean;
  canInvite: boolean;
  canRemove: boolean;
  /** Matched on rather than an id: `Person.id` is the org_users row, while the
   *  session carries the auth account id — the two never compare equal. */
  currentUserEmail: string;
  roles: OrgRole[];
  teamRoleKeys: Set<string>;
  onRemove: (member: Person) => void;
  onChangeRole: (member: Person, roleKey: string) => void;
  onResend: (member: Person) => void;
  onCancelInvite: (member: Person) => void;
  onInviteAgain: (member: Person) => void;
}): ColumnDef<Person, unknown>[] {
  const isSelf = (m: Person) => m.email?.toLowerCase() === currentUserEmail.toLowerCase();
  return [
    {
      id: "name",
      accessorKey: "name",
      header: ({ column }) => <ColumnHeader column={column} title="Member" />,
      enableSorting: true,
      enableHiding: false,
      cell: ({ row }) => {
        const m = row.original;
        const person = personLines(m, "Team member");
        return (
          <div className="flex items-center gap-3">
            <NameAvatar name={person.name} image={m.image} />
            <div className="flex min-w-0 flex-col">
              <span className="truncate font-medium text-ink">{person.name}</span>
              {person.email ? (
                <span className="truncate text-xs text-ink-3">{person.email}</span>
              ) : null}
            </div>
          </div>
        );
      },
    },
    {
      id: "role",
      accessorFn: (m) => m.orgRole.name,
      header: ({ column }) => <ColumnHeader column={column} title="Org role" />,
      cell: ({ row }) => {
        const m = row.original;
        return (
          <RoleCell
            member={m}
            editable={canSetRole && !m.isOwner && !isSelf(m)}
            roles={roles}
            team={teamRoleKeys.has(m.orgRole.key)}
            onChange={onChangeRole}
          />
        );
      },
    },
    {
      id: "items",
      header: ({ column }) => <ColumnHeader column={column} title="Roles on items" />,
      enableSorting: false,
      cell: ({ row }) => <ItemRoleBadges items={row.original.items} />,
    },
    {
      id: "status",
      accessorKey: "status",
      header: ({ column }) => <ColumnHeader column={column} title="Status" />,
      cell: ({ row }) => <MemberStatusBadge state={inviteState(row.original)} />,
    },
    {
      id: "joinedAt",
      accessorKey: "joinedAt",
      header: ({ column }) => <ColumnHeader column={column} title="Joined" />,
      cell: ({ row }) => <span className="text-ink-3">{relativeTime(row.original.joinedAt)}</span>,
    },
    {
      id: "invitedAt",
      accessorKey: "invitedAt",
      header: ({ column }) => <ColumnHeader column={column} title="Invited" />,
      cell: ({ row }) => (
        <span className="text-ink-3">
          {inviteState(row.original) === "invited" ? relativeTime(row.original.invitedAt) : "—"}
        </span>
      ),
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      enableSorting: false,
      enableHiding: false,
      meta: { align: "right" },
      cell: ({ row }) => {
        const m = row.original;
        const state = inviteState(m);
        const invited = state === "invited" && canInvite;
        const invitable = state === "not_invited" && canInvite && m.email !== null;
        const removable = canRemove && !m.isOwner && !isSelf(m);
        if (!invited && !invitable && !removable) return null;
        return (
          <RowActions label={`Actions for ${fullName(m)}`}>
            {invited ? (
              <>
                <DropdownMenuItem onSelect={() => onResend(m)}>Resend invite</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onCancelInvite(m)}>
                  Cancel invite
                </DropdownMenuItem>
              </>
            ) : null}
            {invitable ? (
              <DropdownMenuItem onSelect={() => onInviteAgain(m)}>Invite again</DropdownMenuItem>
            ) : null}
            {(invited || invitable) && removable ? <DropdownMenuSeparator /> : null}
            {removable ? (
              <DropdownMenuItem
                variant="danger"
                onSelect={(e) => {
                  e.preventDefault();
                  onRemove(m);
                }}
              >
                Remove from org
              </DropdownMenuItem>
            ) : null}
          </RowActions>
        );
      },
    },
  ];
}
