import { requireAuth } from "@/lib/auth/server-session";
import { memberApi } from "@/lib/api/server";
import { adaptCourseSummary } from "@/lib/adapt";
import {
  DASHBOARD_PAGE_SIZE,
  courseQueryOf,
  dashboardHref,
  parseDashboardParams,
  toCourseView,
  type SearchParams,
} from "@/lib/dashboard";
import { Pager } from "@/components/primitives/pager";
import { DashboardHeader } from "@/components/dashboard/dashboard-header";
import { GreetingStats } from "@/components/dashboard/greeting-stats";
import { ContinueHero } from "@/components/dashboard/continue-hero";
import { Toolbar } from "@/components/dashboard/toolbar";
import { CourseCollection } from "@/components/dashboard/course-collection";

export default async function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const view = parseDashboardParams(await searchParams);
  const coursesPromise = memberApi.listCourses(courseQueryOf(view));
  const heroPromise = memberApi.listCourses({
    progress: "in_progress",
    sort: "-lastActivityAt",
    page: 1,
    pageSize: 1,
  });
  const countsPromise = Promise.all([
    memberApi.countCourses(),
    memberApi.countCourses("in_progress"),
    memberApi.countCourses("completed"),
  ]);
  const orgPromise = memberApi.org();
  const session = await requireAuth(coursesPromise, heroPromise, countsPromise, orgPromise);
  const [courses, heroPage, [enrolled, inProgress, completed], org] = await Promise.all([
    coursesPromise,
    heroPromise,
    countsPromise,
    orgPromise,
  ]);

  const views = courses.rows.map((c) => toCourseView(adaptCourseSummary(c), c.progress));
  const heroRow = heroPage.rows[0];
  const hero = heroRow ? toCourseView(adaptCourseSummary(heroRow), heroRow.progress) : undefined;
  const lastPage = Math.max(1, Math.ceil(courses.total / DASHBOARD_PAGE_SIZE));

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
