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
import { Content, Organizations, Progress } from "@headless-lms/sdk";

import { statusOf } from "./shared";
import { authHeaders } from "./server-call";
import type {
  Activity,
  Course,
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

const PAGE_SIZE = 100;

/** Every row of a paged list: the first page, then the rest when there are more. */
async function everyPage<Row>(
  read: (page: number) => Promise<{ rows: Row[]; total: number }>,
): Promise<Row[]> {
  const first = await read(1);
  const pages = Math.ceil(first.total / PAGE_SIZE);
  const rest = await Promise.all(
    Array.from({ length: Math.max(pages - 1, 0) }, (_, i) => read(i + 2)),
  );
  return [first, ...rest].flatMap((page) => page.rows);
}

export const memberApi = {
  /** The student's courses, newest first, each with its lesson count and their progress. */
  async listCourses(): Promise<CourseSummary[]> {
    const headers = await authHeaders();
    return everyPage((page) =>
      Content.listCourses({ granted: "true", page, pageSize: PAGE_SIZE }, headers),
    );
  },
  async org(): Promise<Org> {
    return await Organizations.getMemberOrg(await authHeaders());
  },
  async viewer(): Promise<Viewer> {
    return await Organizations.getMemberViewer(await authHeaders());
  },
  async getCourse(courseId: string): Promise<Course | null> {
    const headers = await authHeaders();
    return orNullOn404(() => Content.getCourse({ id: courseId }, headers));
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
  async courseProgress(courseId: string): Promise<{
    activities: Record<string, "in-progress" | "completed">;
    positions: Record<string, unknown>;
  } | null> {
    const headers = await authHeaders();
    return orNull(() => Progress.getMemberCourseProgress({ courseId }, headers));
  },
  /** The student's downloads, newest first, each with its file count. */
  async listDownloads(): Promise<Download[]> {
    const headers = await authHeaders();
    return everyPage((page) =>
      Content.listDownloads({ granted: "true", page, pageSize: PAGE_SIZE }, headers),
    );
  },
  async getDownload(downloadId: string): Promise<DownloadDetail | null> {
    const headers = await authHeaders();
    return orNullOn404(() => Content.getDownload({ downloadId }, headers));
  },
};
