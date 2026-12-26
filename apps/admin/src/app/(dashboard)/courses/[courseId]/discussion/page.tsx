// Comments tab: the course's comments, filtered. The API scopes by course, so
// this tab is the whole moderation surface — there is no global inbox. Comment
// settings live on the Settings tab.
//
// Everything here renders on the server except three leaves: row selection,
// the per-row action strip, and the bulk bar.
import { redirect } from "next/navigation";

import { serverApi } from "@/lib/api/server";
import { requirePermission } from "@/lib/auth/server-permissions";
import { parseListParams } from "@/lib/table/parse-list-params";

import { basePath, listHref, nest, type RawSearchParams } from "./_lib/list-url";
import { CommentStats } from "./_components/comment-stats";
import { CommentFilters } from "./_components/comment-filters";
import { pastLastPage } from "@/components/data-table/page-bounds";
import { UrlSearch } from "@/components/data-table/url-search";
import { CommentEmpty, CommentPager } from "./_components/comment-pager";
import { CommentBody } from "./_components/comment-body";
import { ModerationRow } from "./_components/moderation-row";
import { RowActions } from "./_components/row-actions";
import { SelectionBar, SelectionProvider } from "./_components/selection";
import { authorName } from "@/lib/format";

export default async function CourseCommentsTab({
  params,
  searchParams,
}: {
  params: Promise<{ courseId: string }>;
  searchParams: Promise<RawSearchParams>;
}) {
  const { courseId } = await params;
  await requirePermission("courses:moderate", courseId);
  const search = await searchParams;
  const listParams = parseListParams(search, {
    pageSize: 20,
    initialSort: [{ id: "createdAt", desc: true }],
  });

  const page = await serverApi.listComments(courseId, listParams);

  const path = basePath(courseId);
  const last = pastLastPage(page.total, listParams.page, listParams.pageSize);
  if (last !== null) redirect(listHref(path, search, { page: String(last) }));
  const nodes = nest(page.rows);
  const selectableIds = nodes.map((n) => n.comment.id);
  const lastPage = Math.max(1, Math.ceil(page.total / listParams.pageSize));
  const counts = {
    ...page.counts,
    all: page.counts.pending + page.counts.published + page.counts.removed,
  };

  return (
    <section className="flex flex-col gap-5">
      <CommentStats counts={counts} />

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <CommentFilters
          path={path}
          search={search}
          status={listParams.filters?.status?.[0] ?? ""}
          flagged={listParams.filters?.flagged?.[0] ?? ""}
          counts={counts}
        />
        <div className="flex flex-wrap items-center gap-2">
          <UrlSearch placeholder="Search comments" label="Search comments" />
        </div>
      </div>

      <SelectionProvider>
        {page.rows.length > 0 && <SelectionBar ids={selectableIds} />}

        {page.rows.length === 0 ? (
          <CommentEmpty />
        ) : (
          <div className="flex flex-col gap-3">
            {nodes.map(({ comment, replies }) => (
              <ModerationRow
                key={comment.id}
                id={comment.id}
                authorName={authorName(comment.author)}
                authorImage={comment.author?.image ?? null}
                flagged={comment.flags.length > 0}
                removed={comment.status === "removed"}
                actions={
                  <RowActions
                    id={comment.id}
                    activityId={comment.activity?.id ?? null}
                    replyTo={comment.parentId ?? comment.id}
                    status={comment.status}
                    flagged={comment.flags.length > 0}
                  />
                }
              >
                <CommentBody comment={comment} replies={replies} />
              </ModerationRow>
            ))}
          </div>
        )}
      </SelectionProvider>

      {page.total > listParams.pageSize && (
        <CommentPager
          path={path}
          search={search}
          page={listParams.page}
          lastPage={lastPage}
          total={page.total}
        />
      )}
    </section>
  );
}
