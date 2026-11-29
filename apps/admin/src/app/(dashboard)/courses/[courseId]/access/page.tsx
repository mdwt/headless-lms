import { notFound } from "next/navigation";

import { serverApi } from "@/lib/api/server";
import { requirePermission } from "@/lib/auth/server-permissions";
import { parseListParams } from "@/lib/table/parse-list-params";

import { CourseLearnersTable } from "./_components/course-learners-table";

export default async function CourseAccessTab({
  params,
  searchParams,
}: {
  params: Promise<{ courseId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { courseId } = await params;
  const { permissions } = await requirePermission("progress:read", courseId);
  const seesLearners =
    permissions.has("people:read") &&
    permissions.has("access:read") &&
    permissions.has("courses:read", courseId) &&
    permissions.has("progress:read", courseId);
  if (!seesLearners) notFound();
  const canGrant = permissions.has("access:write") && permissions.has("people:read");

  const listParams = parseListParams(await searchParams, { pageSize: 20, initialSort: [] });

  const [page, summary] = await Promise.all([
    serverApi.courseLearners(courseId, listParams),
    serverApi.courseSummary(courseId),
  ]);
  return (
    <CourseLearnersTable
      courseId={courseId}
      rows={page.rows}
      total={page.total}
      counts={summary.learners}
      params={listParams}
      canGrant={canGrant}
    />
  );
}
