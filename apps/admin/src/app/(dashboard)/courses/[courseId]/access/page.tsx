import { serverApi } from "@/lib/api/server";
import { requirePermission } from "@/lib/auth/server-permissions";
import { parseListParams } from "@/lib/table/parse-list-params";
import { AccessGrantsList } from "@/components/access-grants-list";
import { GrantAccessButton } from "@/components/grant-access-button";

import { CourseLearnersTable } from "./_components/course-learners-table";

export default async function CourseAccessTab({
  params,
  searchParams,
}: {
  params: Promise<{ courseId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { courseId } = await params;
  const { permissions } = await requirePermission(["access:read", "progress:read"], courseId);
  const canGrant = permissions.has("access:write") && permissions.has("people:read");

  const listParams = parseListParams(await searchParams, { pageSize: 20, initialSort: [] });

  const seesLearners =
    permissions.has("people:read") &&
    permissions.has("access:read") &&
    permissions.has("courses:read", courseId) &&
    permissions.has("progress:read", courseId);

  if (seesLearners) {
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

  const page = await serverApi.contentEntitlements(courseId, listParams);

  return (
    <AccessGrantsList
      rows={page.rows}
      total={page.total}
      params={listParams}
      emptyDescription="Students granted access to this course will appear here."
      action={
        canGrant ? <GrantAccessButton contentId={courseId} contentNoun="course" /> : undefined
      }
      emptyAction={
        canGrant ? (
          <GrantAccessButton contentId={courseId} contentNoun="course" variant="secondary" />
        ) : undefined
      }
    />
  );
}
