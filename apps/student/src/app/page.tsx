import { redirect } from "next/navigation";

import { requireAuth } from "@/lib/auth/server-session";
import { memberApi } from "@/lib/api/server";
import {
  DASHBOARD_PAGE_SIZE,
  dashboardHref,
  parseDashboardParams,
  type SearchParams,
} from "@/lib/dashboard";
import { readLibrary } from "@/lib/library";
import { Pager } from "@/components/primitives/pager";
import { DashboardHeader } from "@/components/dashboard/dashboard-header";
import { GreetingStats } from "@/components/dashboard/greeting-stats";
import { ContinueHero } from "@/components/dashboard/continue-hero";
import { Toolbar } from "@/components/dashboard/toolbar";
import { CourseCollection } from "@/components/dashboard/course-collection";

export default async function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const view = parseDashboardParams(await searchParams);
  const libraryPromise = readLibrary(view, memberApi.listCourses);
  const orgPromise = memberApi.org();
  const session = await requireAuth(libraryPromise, orgPromise);
  const [{ views, total, hero, enrolled, inProgress, completed }, org] = await Promise.all([
    libraryPromise,
    orgPromise,
  ]);

  const lastPage = Math.max(1, Math.ceil(total / DASHBOARD_PAGE_SIZE));
  if (view.page > lastPage) redirect(dashboardHref({ ...view, page: lastPage }));

  return (
    <>
      <DashboardHeader
        studentName={session.user.name}
        studentEmail={session.user.email}
        orgName={org.name}
        view={view}
      />
      <main className="mx-auto max-w-[1180px] px-7 pb-[70px] pt-[30px]">
        <GreetingStats
          studentName={session.user.name}
          stats={[
            { value: String(inProgress), label: "in progress" },
            { value: String(completed), label: "completed" },
          ]}
        />

        {hero && <ContinueHero {...hero} />}

        <Toolbar {...view} />

        <div className="flex flex-col gap-6">
          <CourseCollection
            views={views}
            layout={view.layout}
            enrolled={enrolled > 0}
            showAllHref={dashboardHref({ ...view, filter: "all", q: "", page: 1 })}
          />
          <Pager
            page={view.page}
            lastPage={lastPage}
            hrefOf={(page) => dashboardHref({ ...view, page })}
          />
        </div>
      </main>
    </>
  );
}
