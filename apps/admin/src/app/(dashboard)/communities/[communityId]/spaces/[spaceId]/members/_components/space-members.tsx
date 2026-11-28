"use client";

import { Suspense, useState, useTransition, type ReactNode } from "react";
import Link from "@/components/ui/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Check, Mail, UserPlus, X } from "lucide-react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { UrlSearch } from "@/components/data-table/url-search";
import { Field } from "@/components/forms/field";
import { NameAvatar } from "@/components/ui/avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { useRemoteOptions } from "@/components/ui/use-remote-options";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatNumber, personLines, relativeTime } from "@/lib/format";
import type {
  Space,
  SpaceMember,
  SpaceMemberCounts,
  SpaceMembersPage,
  SpaceMemberStatus,
} from "@/lib/api/types";
import { cn } from "@/lib/utils";

import {
  moveSpaceMemberAction,
  searchSpaceCandidatesAction,
  type SpaceMemberMove,
} from "../../../../../actions";
import { MEMBER_PAGE_KEYS, spaceMembersHref } from "../_lib/space-members-url";

type SpaceMembersProps = {
  communityId: string;
  space: Space;
  waiting: { status: SpaceMemberStatus; page: SpaceMembersPage };
  members: SpaceMembersPage;
  counts: SpaceMemberCounts;
  search: string;
};

function nameOf(member: SpaceMember): string {
  return personLines(member.person).name;
}

export function SpaceMembers(props: SpaceMembersProps) {
  return (
    <Suspense fallback={null}>
      <SpaceMembersInner {...props} />
    </Suspense>
  );
}

function SpaceMembersInner({
  communityId,
  space,
  waiting,
  members,
  counts,
  search,
}: SpaceMembersProps) {
  const activeCount = counts.active;
  const [isPending, startTransition] = useTransition();
  const [placing, setPlacing] = useState<"add" | "invite" | null>(null);
  const [removing, setRemoving] = useState<SpaceMember | null>(null);

  function move(orgUserId: string, to: SpaceMemberMove, done: string) {
    return new Promise<boolean>((resolve) => {
      startTransition(async () => {
        try {
          await moveSpaceMemberAction(communityId, space.id, orgUserId, to);
          toast.success(done);
          resolve(true);
        } catch (err) {
          toast.error("Couldn't complete", { description: (err as Error).message });
          resolve(false);
        }
      });
    });
  }

  return (
    <div className="flex flex-col gap-10">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-ink-3 tabular-nums">
          {space.capacity === null
            ? `${formatNumber(activeCount)} ${activeCount === 1 ? "member" : "members"}`
            : `${formatNumber(activeCount)} of ${formatNumber(space.capacity)} seats taken`}
        </p>
        <div className="flex flex-wrap gap-2">
          {space.accessRule === "by_invite" && (
            <Button variant="secondary" size="sm" onClick={() => setPlacing("invite")}>
              <Mail />
              Invite
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={() => setPlacing("add")}>
            <UserPlus />
            Add person
          </Button>
        </div>
      </div>

      {waiting.status === "requested" && (
        <MemberSection
          title="Requests"
          status="requested"
          count={counts.requested}
          page={waiting.page}
          empty="No one is waiting to join."
        >
          {waiting.page.rows.map((m) => (
            <MemberRow
              key={m.id}
              member={m}
              detail={`Asked ${relativeTime(m.createdAt)}`}
              actions={
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={isPending}
                    onClick={() => move(m.orgUserId, "approve", `${nameOf(m)} approved`)}
                  >
                    <Check />
                    Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={isPending}
                    onClick={() => move(m.orgUserId, "decline", "Request declined")}
                  >
                    <X />
                    Decline
                  </Button>
                </>
              }
            />
          ))}
        </MemberSection>
      )}

      {waiting.status === "invited" && (
        <MemberSection
          title="Invitations"
          status="invited"
          count={counts.invited}
          page={waiting.page}
          empty="No open invitations."
        >
          {waiting.page.rows.map((m) => (
            <MemberRow
              key={m.id}
              member={m}
              detail={`Invited ${relativeTime(m.createdAt)}`}
              actions={
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={isPending}
                  onClick={() => move(m.orgUserId, "remove", "Invitation cancelled")}
                >
                  <X />
                  Cancel invitation
                </Button>
              }
            />
          ))}
        </MemberSection>
      )}

      <MemberSection
        title="Members"
        status="active"
        count={counts.active}
        page={members}
        empty={search ? `No members match “${search}”.` : "No one is in this space yet."}
        toolbar={
          activeCount > members.pageSize || search ? (
            <UrlSearch
              placeholder="Search by name or email…"
              label="Search members"
              resetKeys={MEMBER_PAGE_KEYS}
            />
          ) : null
        }
      >
        {members.rows.map((m) => (
          <MemberRow
            key={m.id}
            member={m}
            detail={`Joined ${relativeTime(m.updatedAt)}`}
            actions={
              <Button
                size="sm"
                variant="destructive"
                disabled={isPending}
                onClick={() => setRemoving(m)}
              >
                Remove
              </Button>
            }
          />
        ))}
      </MemberSection>

      <PlaceDialog
        mode={placing}
        communityId={communityId}
        spaceId={space.id}
        pending={isPending}
        onOpenChange={(open) => {
          if (!open) setPlacing(null);
        }}
        onSubmit={async (orgUserId) => {
          const mode = placing ?? "add";
          const ok = await move(
            orgUserId,
            mode,
            mode === "invite" ? "Invitation sent" : "Added to the space",
          );
          if (ok) setPlacing(null);
        }}
      />

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title="Remove from space?"
        description={
          removing ? (
            <>
              <span className="font-medium text-ink">{nameOf(removing)}</span> loses access to{" "}
              {space.name}. They keep the rest of the community.
            </>
          ) : null
        }
        confirmLabel="Remove"
        destructive
        pending={isPending}
        onConfirm={async () => {
          if (removing && (await move(removing.orgUserId, "remove", `${nameOf(removing)} removed`)))
            setRemoving(null);
        }}
      />
    </div>
  );
}

function MemberSection({
  title,
  status,
  count,
  page,
  empty,
  toolbar,
  children,
}: {
  title: string;
  status: SpaceMemberStatus;
  count: number;
  page: SpaceMembersPage;
  empty: string;
  toolbar?: ReactNode;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const lastPage = Math.max(1, Math.ceil(page.total / page.pageSize));
  const hrefFor = (to: number) =>
    spaceMembersHref(pathname, new URLSearchParams(searchParams), { status, page: to });

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
          {title}
          <span className="font-normal text-ink-4 tabular-nums">{formatNumber(count)}</span>
        </h2>
        {toolbar}
      </div>
      {page.rows.length === 0 ? (
        <p className="text-sm text-ink-4">{empty}</p>
      ) : (
        <ul role="list" className="flex flex-col divide-y divide-line border-y border-line">
          {children}
        </ul>
      )}
      {lastPage > 1 ? (
        <div className="flex items-center justify-between text-xs text-ink-3">
          <span className="tabular-nums">
            Page {page.page} of {lastPage}
          </span>
          <div className="flex gap-2">
            <PageLink href={hrefFor(page.page - 1)} disabled={page.page <= 1}>
              Previous
            </PageLink>
            <PageLink href={hrefFor(page.page + 1)} disabled={page.page >= lastPage}>
              Next
            </PageLink>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function PageLink({
  href,
  disabled,
  children,
}: {
  href: string;
  disabled: boolean;
  children: ReactNode;
}) {
  const className = cn(buttonVariants({ size: "sm", variant: "ghost" }));
  if (disabled) {
    return (
      <span aria-disabled className={cn(className, "pointer-events-none opacity-50")}>
        {children}
      </span>
    );
  }
  return (
    <Link href={href} scroll={false} className={className}>
      {children}
    </Link>
  );
}

function MemberRow({
  member,
  detail,
  actions,
}: {
  member: SpaceMember;
  detail: string;
  actions: ReactNode;
}) {
  const { name, email } = personLines(member.person);
  return (
    <li className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-center gap-3">
        <NameAvatar name={name} image={member.person.image} className="size-8" />
        <div className="flex min-w-0 flex-col">
          <p className="truncate text-sm font-medium text-ink">{name}</p>
          <p className="truncate text-sm text-ink-4">
            {email ? `${email} · ` : ""}
            {detail}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5">{actions}</div>
    </li>
  );
}

function PlaceDialog({
  mode,
  communityId,
  spaceId,
  pending,
  onOpenChange,
  onSubmit,
}: {
  mode: "add" | "invite" | null;
  communityId: string;
  spaceId: string;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (orgUserId: string) => void;
}) {
  const [orgUserId, setOrgUserId] = useState("");
  const invite = mode === "invite";
  const candidates = useRemoteOptions(
    async (search) =>
      (await searchSpaceCandidatesAction(communityId, spaceId, search)).map((c) => ({
        value: c.id,
        label: c.name,
        description: c.email ?? undefined,
      })),
    mode !== null,
  );

  return (
    <Dialog
      open={mode !== null}
      onOpenChange={(o) => {
        if (pending) return;
        if (!o) setOrgUserId("");
        onOpenChange(o);
      }}
    >
      <DialogContent className="sm:max-w-md" showCloseButton={!pending}>
        <DialogHeader>
          <DialogTitle>{invite ? "Invite to space" : "Add to space"}</DialogTitle>
          <DialogDescription>
            {invite
              ? "They join once they accept the invitation."
              : "They're placed in the space straight away, with no request or invitation."}
          </DialogDescription>
        </DialogHeader>
        <Field id="space-person" label="Member of the community">
          <Combobox
            id="space-person"
            value={orgUserId}
            onValueChange={setOrgUserId}
            options={candidates.options}
            onSearch={candidates.onSearch}
            searching={candidates.searching}
            placeholder="Select a person"
            searchPlaceholder="Search by name or email…"
            emptyText="No community members to place."
          />
        </Field>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={pending || orgUserId === ""}
            onClick={() => onSubmit(orgUserId)}
          >
            {invite ? "Send invitation" : "Add to space"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
