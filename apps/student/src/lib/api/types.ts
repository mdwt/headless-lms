import type {
  GetMemberViewerResponse,
  ListActivityCommentsResponse,
  GetCourseResponse,
  GetDownloadResponse,
  GetMemberOrgResponse,
  ListCoursesResponse,
  ListDownloadsResponse,
  ListActivitiesResponse,
  ListModulesResponse,
} from "@headless-lms/sdk";

export type Course = GetCourseResponse;
/** The portal org's public identity (branding). */
export type Org = GetMemberOrgResponse;
/** A course as the list serves it, with its lesson count and the caller's progress. */
export type CourseSummary = ListCoursesResponse["rows"][number];
export type CourseProgress = NonNullable<CourseSummary["progress"]>;
export type Module = ListModulesResponse[number];
export type Activity = ListActivitiesResponse[number];

/** One activity's comments as the learner may see them. */
export type ActivityComments = ListActivityCommentsResponse;
export type CommentsConfig = ActivityComments["config"];
export type CommentView = ActivityComments["comments"][number];
export type CommentAuthor = CommentView["author"];
export type ReactionEmoji = NonNullable<CommentView["viewerReaction"]>;
export type ReactionCounts = CommentView["reactions"];
/** Who the caller is inside the session's org. */
export type Viewer = GetMemberViewerResponse;
/** A download as the list serves it, with its file count. */
export type Download = ListDownloadsResponse["rows"][number];
/** One download with its files. */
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
