import { foundById } from "@/lib/api/found";
import { serverApi } from "@/lib/api/server";
import { requirePermission } from "@/lib/auth/server-permissions";
import { parseListParams } from "@/lib/table/parse-list-params";

import { StudentDetailView } from "./student-detail-view";

/**
 * Student detail — pure-RSC (option 2). The Server Component gates on
 * `people:read`, fetches the student and their entitlements from the API via the
 * SDK (cookie-forwarded), and hands them to the client view as PROPS. No
 * react-query, no HydrationBoundary. A missing student renders the not-found page.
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

  const entitlementsPromise = canSeeAccess
    ? serverApi.studentEntitlements(studentId, listParams)
    : Promise.resolve({ rows: [], total: 0, page: 1, pageSize: listParams.pageSize });
  entitlementsPromise.catch(() => {});
  const [student, progress] = await foundById(
    Promise.all([serverApi.getPerson(studentId), serverApi.personProgress(studentId)]),
  );
  const entitlements = await entitlementsPromise;

  return (
    <StudentDetailView
      student={student}
      entitlements={entitlements}
      params={listParams}
      progress={progress}
    />
  );
}
