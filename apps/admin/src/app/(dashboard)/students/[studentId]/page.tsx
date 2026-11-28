import { serverApi } from "@/lib/api/server";
import { requirePermission } from "@/lib/auth/server-permissions";
import { parseListParams } from "@/lib/table/parse-list-params";

import { StudentDetailView } from "./student-detail-view";

/**
 * Student detail — pure-RSC (option 2). The Server Component gates on
 * `people:read`, fetches the student and their entitlements from the API via the
 * SDK (cookie-forwarded), and hands them to the client view as PROPS. No
 * react-query, no HydrationBoundary. A missing student surfaces as a 404 thrown
 * by the SDK, so we let it propagate.
 */
export default async function StudentDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ studentId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { studentId } = await params;
  const listParams = parseListParams(await searchParams, {
    pageSize: 20,
    initialSort: [{ id: "grantedAt", desc: true }],
  });
  const { permissions } = await requirePermission("people:read");
  const canSeeAccess = permissions.has("access:read");

  const [student, entitlements, analytics] = await Promise.all([
    serverApi.getStudent(studentId),
    canSeeAccess
      ? serverApi.studentEntitlements(studentId, listParams)
      : Promise.resolve({ rows: [], total: 0, page: 1, pageSize: listParams.pageSize }),
    serverApi.studentAnalytics(studentId),
  ]);

  return (
    <StudentDetailView
      student={student}
      entitlements={entitlements}
      params={listParams}
      analytics={analytics}
    />
  );
}
