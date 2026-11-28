import "server-only";

/**
 * Server-side member reads for the student surface. Every call threads the
 * incoming request's session cookie via the per-call `headers` option (see
 * `server-call.ts`), never the shared SDK client.
 *
 * A 404 means the student isn't enrolled in (or can't see) the course — the
 * reads return `null` so the RSC page can `notFound()`. A 401 never reaches
 * here: the SDK's error mapping redirects to /session/reset, which revokes the
 * rejected session before handing over to /login.
 */
import { cache } from "react";
import { unstable_rethrow } from "next/navigation";
import {
  Content,
  Organizations,
  Progress,
  type ListMemberCoursesData,
  type ListMemberDownloadsData,
} from "@headless-lms/sdk";

import { statusOf } from "./shared";
import { authHeaders } from "./server-call";
import type {
  Activity,
  Course,
  CoursesPage,
  DownloadDetail,
  DownloadsPage,
  MemberSummary,
  Org,
  OutlineModule,
  Viewer,
} from "./types";

export type CoursesQuery = NonNullable<ListMemberCoursesData["query"]>;
export type DownloadsQuery = NonNullable<ListMemberDownloadsData["query"]>;

/** Run a member read, mapping a 404 to `null` and rethrowing anything else. */
async function orNullOn404<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (e) {
    unstable_rethrow(e);
    if (statusOf(e) === 404) return null;
    throw e;
  }
}

/** Run a read whose failure is tolerable, degrading to `null`. The 401 handler
 *  redirects by throwing, so Next's control-flow errors have to pass through. */
async function orNull<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (e) {
    unstable_rethrow(e);
    return null;
  }
}

const org = cache(async (): Promise<Org> => Organizations.getMemberOrg(await authHeaders()));

const viewer = cache(async (): Promise<Viewer> =>
  Organizations.getMemberViewer(await authHeaders()),
);

const getCourse = cache(async (courseId: string): Promise<Course | null> => {
  const headers = await authHeaders();
  return orNullOn404(() => Content.getMemberCourse({ courseId }, headers));
});

const courseOutline = cache(async (courseId: string): Promise<OutlineModule[] | null> => {
  const headers = await authHeaders();
  return orNullOn404(() => Content.getMemberCourseOutline({ courseId, keys: "title" }, headers));
});

const courseProgress = cache(
  async (
    courseId: string,
  ): Promise<{
    activities: Record<string, "in-progress" | "completed">;
    positions: Record<string, unknown>;
  } | null> => {
    const headers = await authHeaders();
    return orNull(() => Progress.getMemberCourseProgress({ courseId }, headers));
  },
);

export const memberApi = {
  async listCourses(query: CoursesQuery): Promise<CoursesPage> {
    return await Content.listMemberCourses(query, await authHeaders());
  },
  async summary(): Promise<MemberSummary> {
    return await Content.getMemberSummary(await authHeaders());
  },
  org,
  viewer,
  getCourse,
  courseOutline,
  async getActivity(courseId: string, activityId: string): Promise<Activity | null> {
    const headers = await authHeaders();
    return orNullOn404(() => Content.getMemberCourseActivity({ courseId, activityId }, headers));
  },
  courseProgress,
  async listDownloads(query: DownloadsQuery): Promise<DownloadsPage> {
    return await Content.listMemberDownloads(query, await authHeaders());
  },
  async getDownload(downloadId: string): Promise<DownloadDetail | null> {
    const headers = await authHeaders();
    return orNullOn404(() => Content.getMemberDownload({ downloadId }, headers));
  },
};
