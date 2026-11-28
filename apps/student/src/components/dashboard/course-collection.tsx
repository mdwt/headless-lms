"use client";

import { useState } from "react";
import { Content } from "@headless-lms/sdk";

import { ensureClientSdk } from "@/lib/api/client-sdk";
import type { CourseSummary, CoursesPage } from "@/lib/api/types";
import {
  COURSES_PAGE_SIZE,
  courseViewOf,
  type CoursesListQuery,
  type LayoutValue,
} from "@/lib/dashboard";
import { Button } from "@/components/ui/button";
import { CourseCard } from "./course-card";
import { CourseListRow } from "./course-list-row";
import { FilterEmpty, LibraryEmpty } from "./empty-states";

export function CourseCollection({
  first,
  query,
  layout,
  enrolled,
  showAllHref,
}: {
  first: CoursesPage;
  query: CoursesListQuery;
  layout: LayoutValue;
  enrolled: boolean;
  showAllHref: string;
}) {
  const [rows, setRows] = useState<CourseSummary[]>(first.rows);
  const [page, setPage] = useState(first.page);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  if (!enrolled) return <LibraryEmpty />;
  if (rows.length === 0) return <FilterEmpty showAllHref={showAllHref} />;

  const views = rows.map(courseViewOf);
  const more = rows.length < first.total;

  const loadMore = async () => {
    ensureClientSdk();
    setLoading(true);
    setFailed(false);
    try {
      const next = await Content.listMemberCourses({
        ...query,
        page: page + 1,
        pageSize: COURSES_PAGE_SIZE,
      });
      const seen = new Set(rows.map((row) => row.id));
      setRows([...rows, ...next.rows.filter((row) => !seen.has(row.id))]);
      setPage(next.page);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      {layout === "list" ? (
        <div className="flex flex-col gap-3">
          {views.map((v) => (
            <CourseListRow key={v.course.id} {...v} />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-[18px] min-[900px]:grid-cols-2 min-[1080px]:grid-cols-3">
          {views.map((v) => (
            <CourseCard key={v.course.id} {...v} />
          ))}
        </div>
      )}
      {more && (
        <div className="flex flex-col items-center gap-2">
          <Button
            variant="ghostOutline"
            size="pillSm"
            onClick={() => void loadMore()}
            disabled={loading}
          >
            {loading ? "Loading…" : "Show more courses"}
          </Button>
          {failed && <p className="text-[13px] text-ink-3">Couldn&apos;t load more courses.</p>}
        </div>
      )}
    </div>
  );
}
