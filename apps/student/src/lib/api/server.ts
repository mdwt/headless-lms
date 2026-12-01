import "server-only";

/**
 * Server-side reads for the student surface. Every call threads the incoming
 * request's session cookie via the per-call `headers` option (see
 * `server-call.ts`), never the shared SDK client.
 *
 * The course and download lists ask for `granted=true`: what a grant opens to
 * the student. A 404 means the student can't see the course or download — the
 * reads return `null` so the RSC page can `notFound()`. A 401 never reaches
 * here: the SDK's error mapping redirects to /session/reset, which revokes the
 * rejected session before handing over to /login.
 */
import { unstable_rethrow } from "next/navigation";
import { Access, Content, Organizations, Progress } from "@headless-lms/sdk";

import { statusOf } from "./shared";
import { authHeaders } from "./server-call";
import type {
  Activity,
  Course,
  CourseProgress,
  CourseProgressState,
  CourseSort,
  CourseSummary,
  Download,
  DownloadDetail,
  Module,
  Org,
  Viewer,
} from "./types";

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

export const DOWNLOADS_PAGE_SIZE = 24;

export const memberApi = {
  async listCourses(query: {
    progress?: CourseProgressState;
    search?: string;
    sort: CourseSort;
    page: number;
    pageSize: number;
  }): Promise<{ rows: CourseSummary[]; total: number }> {
    const headers = await authHeaders();
    return Content.listCourses({ granted: true, ...query }, headers);
  },
  async countCourses(progress?: CourseProgressState): Promise<number> {
    const headers = await authHeaders();
    const page = await Content.listCourses(
      { granted: true, progress, page: 1, pageSize: 1 },
      headers,
    );
    return page.total;
  },
  async org(): Promise<Org> {
    return await Organizations.getOrganization(await authHeaders());
  },
  async viewer(): Promise<Viewer> {
    return await Access.getMyPermissions(await authHeaders());
  },
  async getCourse(courseId: string): Promise<Course | null> {
    const headers = await authHeaders();
    return orNullOn404(() => Content.getCourse({ courseId }, headers));
  },
  async listModules(courseId: string): Promise<Module[] | null> {
    const headers = await authHeaders();
    return orNullOn404(() => Content.listModules({ courseId }, headers));
  },
  /** The activities of a course the student can see, each with its files' URLs. */
  async listActivities(courseId: string): Promise<Activity[] | null> {
    const headers = await authHeaders();
    return orNullOn404(() => Content.listActivities({ courseId }, headers));
  },
  /** Progress is decoration on an otherwise-renderable page, so any failure
   *  (other than the 401 redirect) degrades to "no progress" rather than
   *  taking the page down. */
  async courseProgress(courseId: string): Promise<CourseProgress | null> {
    const headers = await authHeaders();
    return orNull(() => Progress.getCourseProgress({ courseId }, headers));
  },
  async listDownloads(page: number): Promise<{ rows: Download[]; total: number }> {
    const headers = await authHeaders();
    return Content.listDownloads(
      { granted: true, sort: "title", page, pageSize: DOWNLOADS_PAGE_SIZE },
      headers,
    );
  },
  async getDownload(downloadId: string): Promise<DownloadDetail | null> {
    const headers = await authHeaders();
    return orNullOn404(() => Content.getDownload({ downloadId }, headers));
  },
};
