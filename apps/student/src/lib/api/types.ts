import type {
  GetCourseProgressResponse,
  GetMyPermissionsResponse,
  ListActivityCommentsResponse,
  GetCourseResponse,
  GetDownloadResponse,
  GetOrganizationResponse,
  ListCoursesData,
  ListCoursesResponse,
  ListDownloadsResponse,
  ListActivitiesResponse,
  ListModulesResponse,
} from "@headless-lms/sdk";

export type Course = GetCourseResponse;
/** The organization of the session. */
export type Org = GetOrganizationResponse;
export type CourseSummary = ListCoursesResponse["rows"][number];
/** The caller's progress as a course row carries it. */
export type CourseProgressSummary = NonNullable<CourseSummary["progress"]>;
export type CourseProgressState = NonNullable<NonNullable<ListCoursesData["query"]>["progress"]>;
export type CourseSort = NonNullable<NonNullable<ListCoursesData["query"]>["sort"]>;
/** The caller's own progress in one course, per activity. */
export type CourseProgress = GetCourseProgressResponse;
export type Module = ListModulesResponse[number];
export type Activity = ListActivitiesResponse[number];

/** One page of an activity's comments as the learner may see them. */
export type ActivityCommentsPage = ListActivityCommentsResponse;
export type CommentsConfig = ActivityCommentsPage["config"];
export type CommentListItem = ActivityCommentsPage["rows"][number];
export type CommentAuthor = CommentListItem["author"];
export type ReactionEmoji = NonNullable<CommentListItem["viewerReaction"]>;
export type ReactionCounts = CommentListItem["reactions"];
/** Who the caller is inside the session's org, and what they may do. */
export type Viewer = GetMyPermissionsResponse;
export type Download = ListDownloadsResponse["rows"][number];
export type DownloadDetail = GetDownloadResponse;
export type DownloadAsset = DownloadDetail["files"][number];

/** The editor-agnostic content wrapper stored under `settings.content`. */
export interface ActivityContent {
  config: unknown;
  type: string;
  version?: number;
}
export interface ActivitySettings {
  title?: string;
  published?: boolean;
  content?: ActivityContent;
}
