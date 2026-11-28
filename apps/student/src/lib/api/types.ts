import type {
  GetActivityCommentSettingsResponse,
  GetMemberViewerResponse,
  ListActivityCommentsResponse,
  GetMemberCourseResponse,
  GetMemberDownloadResponse,
  GetMemberOrgResponse,
  ListMemberCoursesResponse,
  ListMemberDownloadsResponse,
  GetActivityCommentSummaryResponse,
  GetMemberCourseActivityResponse,
  GetMemberSummaryResponse,
  GetMemberCourseOutlineResponse,
} from "@headless-lms/sdk";

export type Course = GetMemberCourseResponse;
/** The portal org's public identity (branding). */
export type Org = GetMemberOrgResponse;
export type CoursesPage = ListMemberCoursesResponse;
export type MemberSummary = GetMemberSummaryResponse;
export type CourseSummary = CoursesPage["rows"][number];
export type OutlineModule = GetMemberCourseOutlineResponse[number];
export type Activity = GetMemberCourseActivityResponse;

/** One page of an activity's comments as the learner may see them. */
export type ActivityCommentsPage = ListActivityCommentsResponse;
export type CommentsConfig = GetActivityCommentSettingsResponse;
export type CommentSummary = GetActivityCommentSummaryResponse;
export type CommentView = ActivityCommentsPage["rows"][number];
export type CommentAuthor = CommentView["author"];
export type ReactionEmoji = NonNullable<CommentView["viewerReaction"]>;
export type ReactionCounts = CommentView["reactions"];
/** Who the caller is inside the session's org. */
export type Viewer = GetMemberViewerResponse;
export type DownloadsPage = ListMemberDownloadsResponse;
export type Download = DownloadsPage["rows"][number];
export type DownloadDetail = GetMemberDownloadResponse;
export type DownloadAsset = DownloadDetail["assets"][number];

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
