"use client";

import { Suspense, useState, useTransition } from "react";
import Link from "@/components/ui/link";
import { unstable_rethrow, useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { Pagination } from "@/components/data-table/pagination";
import { RowActions } from "@/components/data-table/row-actions";
import { useDataTable } from "@/components/data-table/use-data-table";
import { EntitlementStatusBadge, ItemRoleBadges, RoleBadge } from "@/components/status-badge";
import { NameAvatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePermissions } from "@/lib/auth/permissions-context";
import {
  formatDate,
  formatNumber,
  fullName,
  personLines,
  relativeTime,
  relativeTimeCompact,
} from "@/lib/format";
import type {
  Entitlement,
  ListParams,
  Paginated,
  Person,
  PersonCourseProgress,
  PersonProgress,
} from "@/lib/api/types";

import { GrantAccessDialog } from "../_components/grant-access-dialog";
import { grantEntitlementAction, revokeEntitlementAction } from "../../entitlements/actions";
import {
  inviteMemberAction,
  removePersonAction,
  resendInviteAction,
} from "../../settings/team/actions";
import { inviteState } from "@/lib/invite-state";
import { isRefusal, UNREACHABLE } from "@/lib/api/refusal";

/**
 * Student detail client view (option 2). The student and their entitlements
 * arrive as PROPS from the Server Component — no `useStudent`/
 * `useStudentEntitlements`, no client query cache, so no loading/error states.
 * Actions show from the viewer's permissions; the RSC gates the page on `people:read`.
 */
export function StudentDetailView({
  student,
  entitlements,
  params,
  progress,
}: {
  student: Person;
  entitlements: Paginated<Entitlement>;
  params: ListParams;
  progress: PersonProgress;
}) {
  const permissions = usePermissions();
  const canSeeAccess = permissions.has("access:read");
  const canGrant = permissions.has("access:write");
  const router = useRouter();
  const [grantOpen, setGrantOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<Entitlement | null>(null);
  const [deleting, startDelete] = useTransition();
  const [resending, startResend] = useTransition();
  const [updatingAccess, startAccessUpdate] = useTransition();

  const onInvite = () =>
    startResend(async () => {
      if (inviteState(student) === "not_invited") {
        if (!student.email) return;
        try {
          const refusal = await inviteMemberAction({ email: student.email });
          if (refusal) {
            toast.error("Couldn't send the invite", { description: refusal.refused });
            return;
          }
          toast.success("Invite sent", { description: student.email });
          router.refresh();
        } catch (e) {
          unstable_rethrow(e);
          toast.error("Couldn't send the invite", { description: UNREACHABLE });
        }
        return;
      }
      try {
        const refusal = await resendInviteAction(student.id);
        if (refusal) {
          toast.error("Couldn't send the invite", { description: refusal.refused });
          return;
        }
        toast.success("Invite sent", { description: student.email });
        router.refresh();
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't send the invite", { description: UNREACHABLE });
      }
    });

  const onReinstate = (e: Entitlement) =>
    startAccessUpdate(async () => {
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
        router.refresh();
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't update access", { description: UNREACHABLE });
      }
    });

  const confirmRevoke = () => {
    if (!revokeTarget) return;
    const target = revokeTarget;
    startAccessUpdate(async () => {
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
        router.refresh();
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't update access", { description: UNREACHABLE });
      }
    });
  };

  // On success we leave the page — the list is revalidated by the action.
  const onDelete = () =>
    startDelete(async () => {
      try {
        const refusal = await removePersonAction(student.id);
        if (refusal) {
          toast.error("Couldn't remove student", { description: refusal.refused });
          return;
        }
        toast.success("Removed from org");
        router.push("/students");
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't remove student", { description: UNREACHABLE });
      }
    });

  return (
    <div className="flex w-full flex-col gap-8">
      <div>
        <Button asChild variant="ghost" size="sm" className="-ml-2 text-ink-3">
          <Link href="/students">
            <ArrowLeft />
            Students
          </Link>
        </Button>
      </div>

      <StudentHeader
        student={student}
        resending={resending}
        onInvite={permissions.has("people:write") ? onInvite : undefined}
        onDelete={permissions.has("people:delete") ? () => setConfirmDelete(true) : undefined}
      />

      <Tabs defaultValue={canSeeAccess ? "access" : "analytics"} className="flex flex-col gap-6">
        <TabsList>
          {canSeeAccess ? <TabsTrigger value="access">Access</TabsTrigger> : null}
          <TabsTrigger value="analytics">Analytics</TabsTrigger>
        </TabsList>

        <TabsContent value="access" className="flex flex-col gap-4">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="text-lg font-semibold tracking-tight text-ink">Entitlements</h2>
            <div className="flex items-center gap-3">
              {entitlements.total > 0 ? (
                <span className="text-sm text-ink-3 tabular-nums">
                  {formatNumber(entitlements.total)} total
                </span>
              ) : null}
              {canGrant ? (
                <Button variant="primary" size="sm" onClick={() => setGrantOpen(true)}>
                  Grant access
                </Button>
              ) : null}
            </div>
          </div>

          {entitlements.total === 0 ? (
            <EmptyEntitlements />
          ) : (
            <div className="flex flex-col gap-4">
              <ul className="divide-y divide-line">
                {entitlements.rows.map((e) => (
                  <EntitlementRow
                    key={e.id}
                    entitlement={e}
                    canChange={canGrant}
                    onRevoke={() => setRevokeTarget(e)}
                    onReinstate={() => onReinstate(e)}
                  />
                ))}
              </ul>
              <Suspense fallback={null}>
                <AccessPager params={params} total={entitlements.total} />
              </Suspense>
            </div>
          )}
        </TabsContent>

        <TabsContent value="analytics" className="flex flex-col gap-8">
          <PersonProgressPanel progress={progress} />
        </TabsContent>
      </Tabs>

      <GrantAccessDialog open={grantOpen} onOpenChange={setGrantOpen} studentId={student.id} />

      <ConfirmDialog
        open={!!revokeTarget}
        onOpenChange={(o) => !o && setRevokeTarget(null)}
        title="Revoke access?"
        description={
          revokeTarget ? (
            <>
              <span className="font-medium text-ink">{fullName(student)}</span> will immediately
              lose access to {revokeTarget.target.title}. You can reinstate it later.
            </>
          ) : (
            ""
          )
        }
        confirmLabel="Revoke access"
        destructive
        pending={updatingAccess}
        onConfirm={confirmRevoke}
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Remove from org?"
        description={
          <>
            This removes <span className="font-medium text-ink">{fullName(student)}</span> from the
            organization, along with their entitlements and progress. This can&apos;t be undone.
          </>
        }
        confirmLabel="Remove from org"
        destructive
        pending={deleting}
        onConfirm={onDelete}
      />
    </div>
  );
}

function StudentHeader({
  student,
  resending,
  onInvite,
  onDelete,
}: {
  student: Person;
  resending: boolean;
  onInvite?: () => void;
  onDelete?: () => void;
}) {
  // A student exists from the moment an admin adds them, so the page has to say
  // whether they have actually arrived.
  const state = inviteState(student);
  const pending = state !== "active";
  const since = student.joinedAt ?? student.invitedAt;
  const stats: { label: string; value: string }[] = [
    { label: "Entitlements", value: String(student.entitlementCount) },
    { label: "Avg. progress", value: `${Math.round(student.avgProgress)}%` },
    { label: "Last active", value: relativeTimeCompact(student.lastActiveAt) },
  ];

  const person = personLines(student, "Student");

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <NameAvatar name={person.name} image={student.image} className="size-12 text-sm" />
          <div className="flex min-w-0 flex-col gap-0.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <h1 className="truncate text-xl font-semibold tracking-tight text-ink text-balance">
                {person.name}
              </h1>
              {state === "invited" && <Badge variant="warning">Invite pending</Badge>}
              {state === "not_invited" && <Badge variant="neutral">Not invited</Badge>}
            </div>
            {person.email ? <p className="truncate text-sm text-ink-3">{person.email}</p> : null}
            <div className="flex flex-wrap items-center gap-1.5 pt-1" aria-label="Roles">
              <RoleBadge name={student.orgRole.name} isOwner={student.isOwner} />
              {student.items.length > 0 ? <ItemRoleBadges items={student.items} /> : null}
            </div>
            {since ? (
              <p className="text-xs text-ink-4">
                {pending ? "Added" : "Joined"} {formatDate(since)}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {pending && onInvite && (state === "invited" || student.email) ? (
            <Button variant="secondary" size="sm" onClick={onInvite} disabled={resending}>
              {state === "invited" ? "Resend invite" : "Send invite"}
            </Button>
          ) : null}
          {onDelete ? (
            <RowActions label="Student actions">
              <DropdownMenuItem variant="danger" onClick={onDelete}>
                Remove from org
              </DropdownMenuItem>
            </RowActions>
          ) : null}
        </div>
      </div>

      <div className="@container">
        <dl className="grid grid-cols-1 divide-y divide-line @sm:grid-cols-3 @sm:divide-x @sm:divide-y-0">
          {stats.map((s) => (
            <div
              key={s.label}
              className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 @sm:px-8 @sm:py-1 @sm:first:pl-0 @sm:last:pr-0"
            >
              <dt className="truncate text-xs text-ink-3">{s.label}</dt>
              <dd className="text-2xl font-semibold tracking-tight text-ink">{s.value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

function EntitlementRow({
  entitlement: e,
  canChange,
  onRevoke,
  onReinstate,
}: {
  entitlement: Entitlement;
  canChange: boolean;
  onRevoke: () => void;
  onReinstate: () => void;
}) {
  const canReinstate = e.status === "revoked" || e.status === "expired";
  return (
    <li className="flex flex-col gap-3 py-4 first:pt-1 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="truncate font-medium text-ink">{e.target.title}</span>
          <EntitlementStatusBadge status={e.status} />
        </div>
        <p className="text-xs text-ink-3">
          Granted {formatDate(e.grantedAt)}
          {" · "}
          {e.revokedAt
            ? `Revoked ${formatDate(e.revokedAt)}`
            : e.expiresAt
              ? `Expires ${relativeTime(e.expiresAt)}`
              : "No expiry"}
        </p>
      </div>
      {canChange ? (
        <div className="flex shrink-0 justify-end">
          <RowActions label="Entitlement actions">
            {e.status === "active" ? (
              <DropdownMenuItem variant="danger" onSelect={onRevoke}>
                Revoke access
              </DropdownMenuItem>
            ) : null}
            {canReinstate ? (
              <DropdownMenuItem onSelect={onReinstate}>Reinstate access</DropdownMenuItem>
            ) : null}
          </RowActions>
        </div>
      ) : null}
    </li>
  );
}

function AccessPager({ params, total }: { params: ListParams; total: number }) {
  const table = useDataTable({ pageSize: params.pageSize, initialSort: params.sort });
  return (
    <Pagination
      page={params.page}
      pageSize={params.pageSize}
      total={total}
      onPageChange={table.setPage}
      onPageSizeChange={table.setPageSize}
    />
  );
}

function EmptyEntitlements() {
  return (
    <div className="grid place-items-center rounded-card border border-dashed border-line bg-surface px-6 py-12 text-center">
      <div className="flex max-w-sm flex-col gap-1">
        <p className="text-sm font-medium text-ink">No entitlements</p>
        <p className="text-sm text-ink-3 text-pretty">
          This student hasn&apos;t been granted access to any courses yet.
        </p>
      </div>
    </div>
  );
}

function ProgressCell({ progress }: { progress: number }) {
  const pct = Math.max(0, Math.min(100, progress));
  return (
    <div className="ml-auto flex w-36 items-center justify-end gap-2.5">
      <div
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-1.5 w-full overflow-hidden rounded-full bg-surface-3"
      >
        <div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} />
      </div>
      <span className="w-9 shrink-0 text-right text-xs text-ink-3">{pct}%</span>
    </div>
  );
}

function CourseProgressRow({ course }: { course: PersonCourseProgress }) {
  return (
    <tr>
      <td className="py-2.5 pr-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="truncate text-ink">{course.title}</span>
          {course.completedAt && <Badge variant="success">Completed</Badge>}
        </div>
      </td>
      <td className="py-2.5 pr-4 whitespace-nowrap text-right text-ink-2 tabular-nums">
        {course.completedActivities}/{course.totalActivities}
      </td>
      <td className="py-2.5 pr-4 whitespace-nowrap text-right text-ink-2">
        {relativeTime(course.lastActivityAt)}
      </td>
      <td className="py-2.5">
        <ProgressCell progress={course.progress} />
      </td>
    </tr>
  );
}

/**
 * Learner record: KPI row (same flat treatment as the course analytics tab)
 * over a per-course progress table, computed against the courses the student
 * currently holds an active entitlement to.
 */
function PersonProgressPanel({ progress }: { progress: PersonProgress }) {
  const stats: { label: string; value: string }[] = [
    { label: "Courses", value: String(progress.enrolled) },
    { label: "Started", value: String(progress.started) },
    { label: "Completed", value: String(progress.completed) },
    { label: "Avg. progress", value: `${progress.avgProgress}%` },
  ];

  return (
    <>
      <div className="@container">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-6 @md:grid-cols-4">
          {stats.map((s) => (
            <div key={s.label} className="flex flex-col gap-1 border-l-2 border-line pl-4">
              <dt className="truncate text-[0.8125rem] text-ink-3">{s.label}</dt>
              <dd className="text-[1.75rem] leading-9 font-semibold tracking-tight text-ink proportional-nums">
                {s.value}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      {progress.courses.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-line px-6 py-10 text-center">
          <h3 className="text-sm font-medium text-ink">No course access</h3>
          <p className="text-sm text-ink-3">
            Progress will appear here once this student has access to a course.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-0.5">
            <h2 className="text-sm font-medium text-ink">Course progress</h2>
            <p className="text-sm text-ink-3">
              Completed activities and last activity per course, across current access.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-ink-3">
                  <th className="py-2 pr-4 font-medium">Course</th>
                  <th className="w-24 py-2 pr-4 text-right font-medium">Activities</th>
                  <th className="w-28 py-2 pr-4 text-right font-medium">Last activity</th>
                  <th className="w-40 py-2 text-right font-medium">Progress</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {progress.courses.map((c) => (
                  <CourseProgressRow key={c.courseId} course={c} />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
