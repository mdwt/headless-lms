"use client";

import { Suspense, useCallback, useMemo, useOptimistic, useState, useTransition } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DataTable, isBlank } from "@/components/data-table/data-table";
import { useDataTable } from "@/components/data-table/use-data-table";
import { UNREACHABLE } from "@/lib/api/refusal";
import { usePermissions } from "@/lib/auth/permissions-context";
import type { Course, ListParams } from "@/lib/api/types";

import { coursesColumns } from "./courses-columns";
import { CourseFormDialog } from "./_components/course-form-dialog";
import { setCoursePublishedAction, deleteCourseAction } from "./actions";

/** Deep-equal on the small, JSON-safe `ListParams` shape (both sides built by
 *  the same `parseListParams`, so key order is stable). */
function sameParams(a: ListParams, b: ListParams): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

// Courses table (client): rows come in as props; edits go through server actions.
function CoursesTableInner({
  rows,
  total,
  params,
  categories,
}: {
  rows: Course[];
  total: number;
  params: ListParams;
  categories: string[];
}) {
  const router = useRouter();
  const permissions = usePermissions();

  const table = useDataTable({ pageSize: params.pageSize, initialSort: params.sort });

  // Navigation in flight: URL is ahead of the rows the server rendered.
  const isStale = !sameParams(table.params, params);

  // Optimistic publish flips. Base resets to `rows` whenever the RSC re-renders,
  // so the optimistic value is discarded once the real (revalidated) row lands.
  const [optimisticRows, applyOptimistic] = useOptimistic(
    rows,
    (state: Course[], patch: { id: string; status: Course["status"] }) =>
      state.map((c) => (c.id === patch.id ? { ...c, status: patch.status } : c)),
  );

  const [isPending, startTransition] = useTransition();

  // Dialog state: undefined course = create, a course = edit.
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Course | undefined>(undefined);

  // Delete confirmation target.
  const [toDelete, setToDelete] = useState<Course | null>(null);

  const canCreate = permissions.has("courses:write");

  const openCreate = useCallback(() => {
    setEditing(undefined);
    setDialogOpen(true);
  }, []);

  const openEdit = useCallback((course: Course) => {
    setEditing(course);
    setDialogOpen(true);
  }, []);

  const goToBuilder = useCallback(
    (course: Course) => router.push(`/courses/${course.id}/content`),
    [router],
  );

  const onTogglePublish = useCallback(
    (course: Course) => {
      const next: Course["status"] = course.status === "published" ? "draft" : "published";
      startTransition(async () => {
        applyOptimistic({ id: course.id, status: next });
        try {
          const refusal = await setCoursePublishedAction(course.id, next);
          if (refusal) {
            toast.error("Couldn't update status", { description: refusal.refused });
            return;
          }
          toast.success(next === "published" ? "Course published" : "Moved to draft");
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
    const course = toDelete;
    startTransition(async () => {
      try {
        const refusal = await deleteCourseAction(course.id);
        if (refusal) {
          toast.error("Couldn't delete course", { description: refusal.refused });
          return;
        }
        toast.success("Course deleted");
        setToDelete(null);
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't delete course", { description: UNREACHABLE });
      }
    });
  }, [toDelete]);

  const columns = useMemo(
    () =>
      coursesColumns({
        permissions,
        onView: goToBuilder,
        onEdit: openEdit,
        onTogglePublish,
        onDelete: setToDelete,
      }),
    [permissions, goToBuilder, openEdit, onTogglePublish],
  );

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Courses"
        subtitle={
          isBlank(total, table) ? undefined : `${total} ${total === 1 ? "course" : "courses"}`
        }
        actions={
          canCreate && !isBlank(total, table) ? (
            <Button variant="primary" onClick={openCreate}>
              New course
            </Button>
          ) : undefined
        }
      />

      <DataTable<Course>
        columns={columns}
        rows={optimisticRows}
        total={total}
        state={table}
        isLoading={false}
        isFetching={isStale || isPending}
        isError={false}
        refetch={() => router.refresh()}
        getRowId={(c) => c.id}
        searchPlaceholder="Search courses…"
        onRowClick={goToBuilder}
        facets={[
          {
            columnId: "status",
            title: "Status",
            options: [
              { label: "Draft", value: "draft" },
              { label: "Published", value: "published" },
            ],
          },
          {
            columnId: "category",
            title: "Category",
            options: categories.map((c) => ({ label: c, value: c })),
          },
        ]}
        emptyTitle="No courses yet"
        emptyDescription={
          canCreate
            ? "Get started by creating your first course."
            : "There are no courses assigned to you yet."
        }
        emptyAction={
          canCreate ? (
            <Button variant="primary" onClick={openCreate}>
              New course
            </Button>
          ) : undefined
        }
      />

      {/* Opened only via gated triggers (create button / Edit menu item). */}
      <CourseFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        course={editing}
        categories={categories}
      />

      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(o) => {
          if (!o) setToDelete(null);
        }}
        title="Delete course?"
        description={
          toDelete ? (
            <>
              This permanently deletes{" "}
              <span className="font-medium text-ink">{toDelete.title}</span>, along with its modules
              and lessons. Everyone with access to it, directly or through a bundle, loses it. This
              can&apos;t be undone.
            </>
          ) : null
        }
        confirmLabel="Delete course"
        destructive
        pending={isPending}
        onConfirm={confirmDelete}
      />
    </div>
  );
}

export function CoursesTable(props: {
  rows: Course[];
  total: number;
  params: ListParams;
  categories: string[];
}) {
  // `useDataTable` reads `useSearchParams()`, which requires a Suspense boundary.
  return (
    <Suspense fallback={null}>
      <CoursesTableInner {...props} />
    </Suspense>
  );
}
