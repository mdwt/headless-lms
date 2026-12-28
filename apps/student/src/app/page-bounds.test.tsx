import { beforeEach, describe, expect, it, vi } from "vitest";

const listCourses = vi.hoisted(() => vi.fn());
const listDownloads = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  redirect: (href: string) => {
    throw new Error(`redirect ${href}`);
  },
}));
vi.mock("next/link", () => ({ default: () => null }));
vi.mock("@/lib/auth/server-session", () => ({
  requireAuth: async () => ({ user: { name: "Sam", email: "sam@example.com" } }),
}));
vi.mock("@/lib/api/server", () => ({
  DOWNLOADS_PAGE_SIZE: 24,
  memberApi: { listCourses, listDownloads, org: async () => ({ name: "School" }) },
}));
vi.mock("@/lib/dashboard", () => import("../lib/dashboard"));
vi.mock("@/lib/library", () => import("../lib/library"));
vi.mock("@/lib/pagination", () => import("../lib/pagination"));
vi.mock("@/components/primitives/pager", () => ({ Pager: () => null }));
vi.mock("@/components/dashboard/dashboard-header", () => ({ DashboardHeader: () => null }));
vi.mock("@/components/dashboard/greeting-stats", () => ({ GreetingStats: () => null }));
vi.mock("@/components/dashboard/continue-hero", () => ({ ContinueHero: () => null }));
vi.mock("@/components/dashboard/toolbar", () => ({ Toolbar: () => null }));
vi.mock("@/components/dashboard/course-collection", () => ({ CourseCollection: () => null }));

import DownloadsPage from "./downloads/page";
import CoursesPage from "./page";

type Params = Record<string, string>;
const courses = (params: Params) => CoursesPage({ searchParams: Promise.resolve(params) });
const downloads = (params: Params) => DownloadsPage({ searchParams: Promise.resolve(params) });

beforeEach(() => {
  listCourses.mockReset().mockResolvedValue({ rows: [], total: 50 });
  listDownloads.mockReset().mockResolvedValue({ rows: [], total: 50 });
});

describe("a page past the last one", () => {
  it("leads to the last page of courses, and keeps the filter, the order and the search", async () => {
    await expect(courses({ page: "999" })).rejects.toThrow("redirect /?page=3");
    await expect(
      courses({ page: "999", filter: "completed", sort: "title", q: "wheel" }),
    ).rejects.toThrow("redirect /?filter=completed&sort=title&q=wheel&page=3");
  });

  it("leads to the plain address when there is one page", async () => {
    listCourses.mockResolvedValue({ rows: [], total: 3 });
    listDownloads.mockResolvedValue({ rows: [], total: 0 });
    await expect(courses({ page: "2" })).rejects.toThrow(/^redirect \/$/);
    await expect(downloads({ page: "2" })).rejects.toThrow(/^redirect \/downloads$/);
  });

  it("leads to the last page of downloads", async () => {
    await expect(downloads({ page: "999" })).rejects.toThrow("redirect /downloads?page=3");
  });

  it("keeps oversized page numbers within the API limit before redirecting", async () => {
    const page = "9007199254740992";

    await expect(courses({ page })).rejects.toThrow("redirect /?page=3");
    expect(listCourses).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ page: Number.MAX_SAFE_INTEGER }),
    );

    await expect(downloads({ page })).rejects.toThrow("redirect /downloads?page=3");
    expect(listDownloads).toHaveBeenCalledWith(Number.MAX_SAFE_INTEGER);
  });
});

it("shows a page that exists", async () => {
  await expect(courses({ page: "3" })).resolves.toBeTruthy();
  await expect(downloads({ page: "3" })).resolves.toBeTruthy();
});
