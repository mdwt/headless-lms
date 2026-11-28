/**
 * Domain types for the management dashboard.
 *
 * These are derived from the generated SDK (`@headless-lms/sdk`), which is
 * generated from the API contract package — a single source of truth shared by
 * the server, the OpenAPI spec, and this client. The hand-written mock types
 * are gone; everything here tracks the real API.
 */

import type {
  GetAssetResponse,
  GetAutomationResponse,
  GetCourseResponse,
  ListCommentsResponse,
  GetBundleResponse,
  GetCommunityAnalyticsResponse,
  GetCommunityMessageQueueResponse,
  GetCommunityNotificationCategoriesResponse,
  GetCommunityResponse,
  GetDownloadResponse,
  GetEventAnalyticsResponse,
  GetEventResponse,
  GetCourseAnalyticsResponse,
  GetEnrollmentSeriesResponse,
  GetOverviewResponse,
  GetStudentAnalyticsResponse,
  GetStudentResponse,
  GetWebhookResponse,
  GrantEntitlementResponse,
  GetActivityResponse,
  ListActivityAssetsResponse,
  ListActivityOutlineResponse,
  ListAssetsResponse,
  ListAutomationActionsResponse,
  ListAutomationRunsResponse,
  ListAutomationTriggersResponse,
  ListApiKeyRolesResponse,
  ListApiKeysResponse,
  ListAppsResponse,
  ListAvailableIntegrationsResponse,
  ListConnectedAppsResponse,
  ListBundleItemsResponse,
  ListBundlesResponse,
  ListConnectionsResponse,
  ListCommunityMembersResponse,
  ListCourseLearnersData,
  ListCourseLearnersResponse,
  ListCommunitySpaceRosterResponse,
  ListCommunitySpacesResponse,
  ListNotificationTypesResponse,
  ListCoursesResponse,
  ListDownloadAssetsResponse,
  ListDownloadsResponse,
  ListEntitlementsResponse,
  ListEventAssetsResponse,
  ListEventAttendeesResponse,
  ListEventsResponse,
  ListTeamResponse,
  ListRolesResponse,
  ListRolesOnResponse,
  ListModulesResponse,
  ListStudentsResponse,
  RequestUploadResponse,
  UpdateCourseSettingsResponse,
} from "@headless-lms/sdk";

// --- entities (straight from the SDK responses) ----------------------------

export type ConnectedApp = ListConnectedAppsResponse[number];
export type OrgApp = ListAppsResponse[number];
export type ApiKeySummary = ListApiKeysResponse[number];
export type ApiKeyRole = ListApiKeyRolesResponse[number];

export type Course = GetCourseResponse;
export type CourseStatus = Course["status"];
/** Course-wide delivery settings, served composed and complete on the course. */
export type CourseSettings = UpdateCourseSettingsResponse;

export type Download = GetDownloadResponse;
export type DownloadStatus = Download["status"];
/** A download's file as the API serves it: the link row with its file's name, type, size and URL. */
export type DownloadAsset = ListDownloadAssetsResponse[number];

export type EventItem = GetEventResponse;
export type EventStatus = EventItem["status"];
export type EventSettings = EventItem["settings"];
export type EventLocation = EventItem["location"];
export type EventRecording = NonNullable<EventItem["recording"]>;
export type EventFile = ListEventAssetsResponse[number];
export type EventsPage = ListEventsResponse;
export type EventAttendeesPage = ListEventAttendeesResponse;
export type EventAttendee = EventAttendeesPage["rows"][number];
export type EventAnalytics = GetEventAnalyticsResponse;

export type Bundle = GetBundleResponse;
/** Bare bundle→content link row, exactly as the API stores it. */
export type BundleItem = ListBundleItemsResponse[number];
/** A bundle as the list serves it, with what it contains, plus those items' ids. */
export type BundleRow = ListBundlesResponse["rows"][number] & { contentIds: string[] };

export type Module = ListModulesResponse[number];

/**
 * An activity as the API serves it: a row whose content-specific data lives in
 * the opaque `settings` blob, with `assetUrls` for the files it links.
 */
export type Activity = GetActivityResponse;
export type ActivityAssetLink = ListActivityAssetsResponse[number];
/** An activity in the course outline: its settings carry only the keys the outline asks for. */
export type ActivityNode = ListActivityOutlineResponse[number];

/** The module→activity tree, composed client-side from the modules and the outline. */
export type ModuleTree = Module & { activities: ActivityNode[] };

/**
 * The activity's authored content, stored inside `settings.content`. `config`
 * is the installed editor's opaque output blob; `type` (+ optional `version`)
 * tags which editor format produced it, so renderers can refuse foreign blobs.
 * Deliberately editor-agnostic — no editor types leak into the store or here.
 */
export interface ActivityContent {
  config: unknown;
  type: string;
  version?: number;
}

/**
 * Admin-side view of the opaque `settings` blob. The API stores it as `unknown`;
 * the editor reads/writes these fields, defaulting anything missing.
 */
export interface ActivitySettings {
  title?: string;
  body?: string;
  published?: boolean;
  content?: ActivityContent;
  /** What marks this activity complete for a student. */
  completion?: ActivityCompletionRule;
  /** Per-activity override of the course's transcript-download setting. */
  transcriptDownloads?: ActivityTranscriptRule;
  /** Per-activity override of the course's comments setting. */
  comments?: ActivityCommentsRule;
}

export type ActivityCompletionRule = "view" | "video" | "manual";
export type ActivityTranscriptRule = "inherit" | "always" | "never";
export type ActivityCommentsRule = "inherit" | "always" | "never";

/**
 * Form payload for creating/updating an activity. Maps onto the SDK's
 * `SaveActivity` body (`{ settings?, assetIds? }`); `api.saveActivity` sends it.
 */
export interface SaveActivityInput {
  id?: string;
  settings?: unknown;
  assetIds?: string[];
}

export type Student = GetStudentResponse;

/** An entitlement as the API stores and returns it from a grant or a revoke. */
export type EntitlementRecord = GrantEntitlementResponse;

/** An entitlement grant row as the API lists it: the grant, the student, and what it opens. */
export type EntitlementGrant = ListEntitlementsResponse["rows"][number];
/** active|expired|revoked — `expired` is derived client-side from `expiresAt`. */
export type EntitlementStatus = EntitlementGrant["status"] | "expired";

/** The type of a single grantable, bundleable content item. */
export type ContentType = "course" | "download" | "community" | "event";

/** A grant row with its derived status and the id of what it opens. */
export type Entitlement = Omit<EntitlementGrant, "status"> & {
  status: EntitlementStatus;
  content: { id: string; type: ContentType | "bundle"; title: string };
};

export type Member = ListTeamResponse["rows"][number];
export type MemberStatus = Member["status"];
export type ItemRole = Member["items"][number];
export type OrgRole = ListRolesResponse[number];
export type RoleOnItem = ListRolesOnResponse[number];

export type OverviewStats = GetOverviewResponse;
export type EnrollmentSeries = GetEnrollmentSeriesResponse;
export type EnrollmentPoint = EnrollmentSeries[number];
export type CourseAnalytics = GetCourseAnalyticsResponse;
export type CourseActivityEngagement = CourseAnalytics["activities"][number];
export type CourseLearnersPage = ListCourseLearnersResponse;
export type CourseLearner = CourseLearnersPage["rows"][number];
export type CourseLearnerSort = NonNullable<ListCourseLearnersData["query"]>["sort"] & string;
export type LearnerCounts = CourseLearnersPage["counts"];
export type StudentAnalytics = GetStudentAnalyticsResponse;
export type StudentCourseProgress = StudentAnalytics["courses"][number];

// --- media library (assets) ------------------------------------------------

// --- integrations -----------------------------------------------------------

export type AvailableIntegration = ListAvailableIntegrationsResponse[number];
export type IntegrationConnection = ListConnectionsResponse[number];
export type IntegrationStatus = "connected" | "inactive" | "not_connected";

// --- automations ------------------------------------------------------------

export type Automation = GetAutomationResponse;
export type AutomationKind = Automation["kind"];
export type AutomationAction = Automation["actions"][number];
export type AutomationRunsPage = ListAutomationRunsResponse;
export type AutomationRun = AutomationRunsPage["rows"][number];
export type AutomationRunStatus = AutomationRun["status"];
export type Webhook = GetWebhookResponse;
export type AvailableAction = ListAutomationActionsResponse[number];
export type AutomationTriggerInfo = ListAutomationTriggersResponse["triggers"][number];

export type Asset = GetAssetResponse;
export type AssetKind = Asset["kind"];
export type AssetStatus = Asset["status"];
export type UploadTicket = RequestUploadResponse;

// Page envelopes (shape: { rows, total, page, pageSize }).
export type CoursesPage = ListCoursesResponse;
export type DownloadsPage = ListDownloadsResponse;
export type BundlesPage = ListBundlesResponse;
export type StudentsPage = ListStudentsResponse;
export type EntitlementsPage = ListEntitlementsResponse;
export type MembersPage = ListTeamResponse;
export type AssetsPage = ListAssetsResponse;

// --- discussion --------------------------------------------------------------

export type CommentsPage = ListCommentsResponse;
export type CommentListItem = CommentsPage["rows"][number];
export type CommentReportSummary = CommentListItem["reports"][number];
export type CommentStatus = CommentListItem["status"];
/** A course's comment settings. Not a resource of its own: they ride on the
 *  course payload, so read and write both go through course settings. */
export type CommentSettings = NonNullable<CourseSettings["comments"]>;

// --- community ---------------------------------------------------------------

export type Community = GetCommunityResponse;
export type CommunityStatus = Community["status"];
export type DmSettings = Community["settings"]["dm"];
export type DigestSchedule = NonNullable<Community["settings"]["digest"]>;
export type CommunityAnalytics = GetCommunityAnalyticsResponse;
export type CommunityMember = ListCommunityMembersResponse["rows"][number];

export type Space = ListCommunitySpacesResponse[number];
export type SpaceAccessRule = Space["accessRule"];
export type SpaceSettings = Space["settings"];
export type SpaceTopic = Space["topics"][number];
export type SpaceLinkRow = Space["links"][number];

export type SpaceRosterPage = ListCommunitySpaceRosterResponse;
export type SpaceRosterEntry = SpaceRosterPage["rows"][number];
export type SpaceMemberStatus = SpaceRosterEntry["status"];
export type SpaceRosterCounts = SpaceRosterPage["counts"];

export type MessageQueueEntry = GetCommunityMessageQueueResponse["entries"][number];

export interface QueuePerson {
  firstName: string | null;
  lastName: string | null;
  displayName: string | null;
  imageUrl: string | null;
  image: string | null;
}

export interface QueueEntry {
  id: string;
  space: { id: string; name: string };
  author: QueuePerson;
  title: string | null;
  excerpt: string;
  createdAt: string | null;
  flags: string[];
}

export interface CommunityModeration {
  pending: QueueEntry[];
  flaggedPosts: QueueEntry[];
  flaggedComments: QueueEntry[];
  totals: { pending: number; flaggedPosts: number; flaggedComments: number };
  limit: number;
  messages: MessageQueueEntry[];
}

// --- auth / session (not part of the resource API) -------------------------

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  image: string | null;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
}

// --- list transport (client-side table state → API query) ------------------

export interface ListParams {
  page: number;
  pageSize: number;
  search?: string;
  sort?: { id: string; desc: boolean }[];
  /** column id -> selected values (faceted filters). */
  filters?: Record<string, string[]>;
}

export interface Paginated<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
}

// --- notification categories -------------------------------------------------

export type NotificationCategoryList = GetCommunityNotificationCategoriesResponse;
export type NotificationCategory = NotificationCategoryList["categories"][number];
export type NotificationCover = NotificationCategory["covers"][number];
export type NotificationReason = NotificationCover["reasons"][number];
export type NotificationTypeInfo = ListNotificationTypesResponse[number];
