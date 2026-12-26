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
  const canGrant = permissions.has("access:write") && permissions.has("people:read");

  const listParams = parseListParams(await searchParams, { pageSize: 20, initialSort: [] });
  const [page, course] = await Promise.all([
    serverApi.courseLearners(courseId, listParams),
    serverApi.getCourse(courseId),
  ]);

  return (
    <CourseLearnersTable
      courseId={courseId}
      draft={course.status === "draft"}
      rows={page.rows}
      total={page.total}
      counts={page.counts}
      params={listParams}
      canGrant={canGrant}
    />
  );
}
