import { requireAuth } from "@/lib/auth/server-session";
import { memberApi } from "@/lib/api/server";
import {
  COURSES_PAGE_SIZE,
  courseViewOf,
  coursesQuery,
  dashboardHref,
  parseDashboardParams,
  type SearchParams,
} from "@/lib/dashboard";
import { DashboardHeader } from "@/components/dashboard/dashboard-header";
import { GreetingStats } from "@/components/dashboard/greeting-stats";
import { ContinueHero } from "@/components/dashboard/continue-hero";
import { Toolbar } from "@/components/dashboard/toolbar";
import { CourseCollection } from "@/components/dashboard/course-collection";

export default async function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const view = parseDashboardParams(await searchParams);
  const query = coursesQuery(view);
  const coursesPromise = memberApi.listCourses({ ...query, pageSize: COURSES_PAGE_SIZE });
  const heroPromise = memberApi.listCourses({
    progress: "in_progress",
    sort: "-lastActivityAt",
    pageSize: 1,
  });
  const summaryPromise = memberApi.summary();
  const orgPromise = memberApi.org();
  const session = await requireAuth(coursesPromise, heroPromise, summaryPromise, orgPromise);
  const [courses, inProgress, summary, org] = await Promise.all([
    coursesPromise,
    heroPromise,
    summaryPromise,
    orgPromise,
  ]);
  const counts = summary.courses;

  const heroCourse = inProgress.rows[0];
  const hero = heroCourse ? courseViewOf(heroCourse) : undefined;

  return (
    <>
      <DashboardHeader
        studentName={session.user.name}
        studentEmail={session.user.email}
        orgName={org.name}
      />
      <main className="mx-auto max-w-[1180px] px-7 pb-[70px] pt-[30px]">
        <GreetingStats
          studentName={session.user.name}
          stats={[
            { value: String(counts.inProgress), label: "in progress" },
            { value: String(counts.completed), label: "completed" },
          ]}
        />

        {hero && <ContinueHero {...hero} />}

        <Toolbar {...view} />

        <CourseCollection
          key={JSON.stringify(query)}
          first={courses}
          query={query}
          layout={view.layout}
          enrolled={counts.notStarted + counts.inProgress + counts.completed > 0}
          showAllHref={dashboardHref({ ...view, filter: "all" })}
        />
      </main>
    </>
  );
}
