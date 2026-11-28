import "server-only";

import { cache } from "react";

/**
 * Server-side reads used by Server Components to prefetch data for React-Query
 * hydration.
 *
 * The SDK `client` is a module-level singleton with a global `credentials:
 * "include"`. On the server it is shared across all concurrent requests/users,
 * so mutating it to attach a per-request cookie would leak cookies between
 * users. Instead every call threads the incoming request's cookie via the
 * per-call `headers` option — never `client.setConfig` with request state.
 * `configureSdk` only sets the (constant) baseUrl and the error mapping.
 *
 * Only SSR-prefetched **read** methods live here. Mutations and the browser-side
 * upload flow (presigned PUT straight to storage) stay client-side and are
 * never prefetched. Query serialization goes through the
 * shared `toQuery` so prefetch keys match client keys exactly (cache hit, no
 * refetch on first paint).
 */

import {
  Access,
  Apps,
  Assets,
  Automations,
  Communities,
  Content,
  Discussion,
  Entitlements,
  Events,
  Integrations,
  Notifications,
  People,
  Reporting,
  Roles,
  type ListEventsData,
} from "@headless-lms/sdk";

import { oneOf, SORTS, sortOf, toQuery } from "./shared";
import { ORDERED_PAGE_SIZE, orderedPage, type OrderedPage } from "./ordered-page";
import { entitlementStatusOf } from "./compose";
import { authHeaders } from "./server-call";
import { ApiError } from "./http";
import type {
  ApiKeyRole,
  ApiKeySummary,
  Asset,
  ConnectedApp,
  OrgApp,
  Automation,
  AutomationKind,
  AutomationRunsPage,
  BundleRow,
  AutomationTriggerInfo,
  AvailableAction,
  AvailableIntegration,
  Activity,
  Course,
  CourseAnalytics,
  CourseLearnersPage,
  CourseSummary,
  DownloadSummary,
  Download,
  DownloadAsset,
  EnrollmentSeries,
  Entitlement,
  EntitlementGrant,
  EventAnalytics,
  EventAttendee,
  EventFile,
  EventItem,
  IntegrationConnection,
  ListParams,
  Member,
  OrgRole,
  RoleOnItem,
  RolesQuery,
  NotificationCategoryList,
  NotificationTypeInfo,
  ModuleTree,
  OverviewStats,
  Paginated,
  CommentsPage,
  Community,
  CommunityMember,
  CommunitySummary,
  ModerationSummary,
  ModerationItem,
  ModerationItemsPage,
  ModerationItemsQuery,
  Space,
  SpaceMemberCounts,
  SpaceMembersPage,
  SpaceMemberStatus,
  Student,
  StudentAnalytics,
  Webhook,
} from "./types";
import type { PermissionDefinition } from "@/lib/permissions";

function entitlementOf(grant: EntitlementGrant): Entitlement {
  return { ...grant, status: entitlementStatusOf(grant) };
}

function entitlementPage(page: Paginated<EntitlementGrant>): Paginated<Entitlement> {
  return { ...page, rows: page.rows.map(entitlementOf) };
}

function eventRange(filter: string | undefined): { from?: string; to?: string } {
  const now = new Date().toISOString();
  if (filter === "upcoming") return { from: now };
  if (filter === "past") return { to: now };
  return {};
}

const LEARNER_STATUSES = ["active", "expired", "revoked"] as const;

function learnerStatus(params: ListParams): (typeof LEARNER_STATUSES)[number] | undefined {
  const status = params.filters?.status?.[0];
  return LEARNER_STATUSES.find((value) => value === status);
}

const reads = {
  // reporting
  async overview(): Promise<OverviewStats> {
    return await Reporting.getOverview(await authHeaders());
  },
  async enrollmentSeries(days: number): Promise<EnrollmentSeries> {
    return await Reporting.getEnrollmentSeries({ days }, await authHeaders());
  },
  async courseAnalytics(courseId: string): Promise<CourseAnalytics> {
    return await Reporting.getCourseAnalytics({ id: courseId }, await authHeaders());
  },
  async courseEnrollmentSeries(courseId: string, days: number): Promise<EnrollmentSeries> {
    return await Reporting.getCourseEnrollmentSeries({ id: courseId, days }, await authHeaders());
  },
  async courseLearners(courseId: string, params: ListParams): Promise<CourseLearnersPage> {
    return await Reporting.listCourseLearners(
      {
        courseId,
        page: params.page,
        pageSize: params.pageSize,
        search: params.search || undefined,
        status: learnerStatus(params),
        sort: sortOf(params, SORTS.learners),
      },
      await authHeaders(),
    );
  },
  async courseSummary(courseId: string): Promise<CourseSummary> {
    return await Reporting.getCourseSummary({ courseId }, await authHeaders());
  },

  // courses
  async listCourses(params: ListParams): Promise<Paginated<Course>> {
    return await Content.listCourses(
      toQuery(params, ["status", "category"], SORTS.courses),
      await authHeaders(),
    );
  },
  async getCourse(id: string): Promise<Course> {
    return await Content.getCourse({ id }, await authHeaders());
  },
  async courseOutline(courseId: string): Promise<ModuleTree[]> {
    return await Content.getCourseOutline(
      { courseId, keys: "title,published" },
      await authHeaders(),
    );
  },
  async getCourseActivity(courseId: string, activityId: string): Promise<Activity | null> {
    try {
      return await Content.getCourseActivity({ courseId, activityId }, await authHeaders());
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }
  },
  // bundles
  async listBundles(params: ListParams): Promise<Paginated<BundleRow>> {
    return await Content.listBundles(toQuery(params, [], SORTS.bundles), await authHeaders());
  },

  // downloads
  async listDownloads(params: ListParams): Promise<Paginated<Download>> {
    return await Content.listDownloads(
      toQuery(params, ["status", "category"], SORTS.downloads),
      await authHeaders(),
    );
  },
  async getDownload(downloadId: string): Promise<Download> {
    return await Content.getDownload({ downloadId }, await authHeaders());
  },
  async listDownloadAssets(downloadId: string, page = 1): Promise<OrderedPage<DownloadAsset>> {
    return orderedPage(
      await Content.listDownloadAssets(
        { downloadId, page, pageSize: ORDERED_PAGE_SIZE },
        await authHeaders(),
      ),
    );
  },
  async downloadSummary(downloadId: string): Promise<DownloadSummary> {
    return await Reporting.getDownloadSummary({ downloadId }, await authHeaders());
  },

  // events
  async listEvents(params: ListParams): Promise<Paginated<EventItem>> {
    const sort = params.sort?.[0];
    const { status } = toQuery(params, ["status"], []) as Pick<
      NonNullable<ListEventsData["query"]>,
      "status"
    >;
    return await Events.listEvents(
      {
        page: params.page,
        pageSize: params.pageSize,
        search: params.search || undefined,
        sort: sort
          ? (`${sort.desc ? "-" : ""}${sort.id === "title" ? "title" : "startsAt"}` as const)
          : undefined,
        status,
        ...eventRange(oneOf(params, "startsAt")),
      },
      await authHeaders(),
    );
  },
  async getEvent(eventId: string): Promise<EventItem> {
    return await Events.getEvent({ eventId }, await authHeaders());
  },
  async listEventAssets(eventId: string, page = 1): Promise<OrderedPage<EventFile>> {
    return orderedPage(
      await Events.listEventAssets(
        { eventId, page, pageSize: ORDERED_PAGE_SIZE },
        await authHeaders(),
      ),
    );
  },
  async eventAttendees(eventId: string, params: ListParams): Promise<Paginated<EventAttendee>> {
    return await Events.listEventAttendees(
      {
        eventId,
        page: params.page,
        pageSize: params.pageSize,
        search: params.search || undefined,
        sort: sortOf(params, SORTS.attendees),
      },
      await authHeaders(),
    );
  },
  async eventAnalytics(eventId: string): Promise<EventAnalytics> {
    return await Events.getEventAnalytics({ eventId }, await authHeaders());
  },

  // students
  async listStudents(params: ListParams): Promise<Paginated<Student>> {
    return await People.listStudents(toQuery(params, [], SORTS.students), await authHeaders());
  },
  async getStudent(id: string): Promise<Student> {
    return await People.getStudent({ id }, await authHeaders());
  },
  async studentAnalytics(id: string): Promise<StudentAnalytics> {
    return await Reporting.getStudentAnalytics({ id }, await authHeaders());
  },
  async studentEntitlements(
    orgUserId: string,
    params: ListParams,
  ): Promise<Paginated<Entitlement>> {
    const page = await Entitlements.listEntitlements(
      { ...toQuery(params, ["status"], SORTS.entitlements), orgUserId },
      await authHeaders(),
    );
    return entitlementPage(page);
  },

  // entitlements
  async listEntitlements(params: ListParams): Promise<Paginated<Entitlement>> {
    const page = await Entitlements.listEntitlements(
      toQuery(params, ["status", "source"], SORTS.entitlements),
      await authHeaders(),
    );
    return entitlementPage(page);
  },
  async contentEntitlements(
    contentId: string,
    params: ListParams,
  ): Promise<Paginated<Entitlement>> {
    const page = await Entitlements.listEntitlements(
      { ...toQuery(params, ["status"], SORTS.entitlements), contentId },
      await authHeaders(),
    );
    return entitlementPage(page);
  },

  // discussion (the comment list; settings ride on the course payload)
  /** The staff comment list, scoped to one course. `status` and `reported` are
   *  the two facets the Comments tab exposes; `reported` goes over the wire as
   *  a string because query values always do. */
  async listComments(courseId: string, params: ListParams): Promise<CommentsPage> {
    const reported = oneOf(params, "reported");
    return await Discussion.listComments(
      {
        ...toQuery(params, ["status"], SORTS.comments),
        courseId,
        ...(reported === undefined ? {} : { reported }),
      },
      await authHeaders(),
    );
  },

  // members
  async listMembers(params: ListParams): Promise<Paginated<Member>> {
    return await People.listTeam(
      toQuery(params, ["roleKey", "status"], SORTS.team),
      await authHeaders(),
    );
  },
  // roles
  async listRoles(query: RolesQuery): Promise<Paginated<OrgRole>> {
    return await Roles.listRoles(query, await authHeaders());
  },
  async rolesOn(contentId: string, params: ListParams): Promise<Paginated<RoleOnItem>> {
    return await People.listRolesOn(
      {
        contentId,
        page: params.page,
        pageSize: params.pageSize,
        search: params.search || undefined,
      },
      await authHeaders(),
    );
  },
  async permissionList(): Promise<PermissionDefinition[]> {
    return await Access.listPermissions(await authHeaders());
  },

  // communities
  async listCommunities(params: ListParams): Promise<Paginated<Community>> {
    return await Communities.listCommunities(
      toQuery(params, ["status"], SORTS.communities),
      await authHeaders(),
    );
  },
  async getCommunity(communityId: string): Promise<Community> {
    return await Communities.getCommunity({ communityId }, await authHeaders());
  },
  async communitySpaces(communityId: string, page = 1): Promise<OrderedPage<Space>> {
    return orderedPage(
      await Communities.listCommunitySpaces(
        { communityId, page, pageSize: ORDERED_PAGE_SIZE },
        await authHeaders(),
      ),
    );
  },
  async getSpace(communityId: string, spaceId: string): Promise<Space> {
    return await Communities.getSpace({ communityId, spaceId }, await authHeaders());
  },
  async communityMembers(
    communityId: string,
    params: ListParams,
  ): Promise<Paginated<CommunityMember>> {
    return await Communities.listCommunityMembers(
      {
        communityId,
        page: params.page,
        pageSize: params.pageSize,
        search: params.search || undefined,
        sort: sortOf(params, SORTS.communityMembers),
      },
      await authHeaders(),
    );
  },
  async spaceMembers(
    communityId: string,
    spaceId: string,
    query: {
      status: SpaceMemberStatus;
      page: number;
      pageSize: number;
      search?: string;
    },
  ): Promise<SpaceMembersPage> {
    return await Communities.listCommunitySpaceMembers(
      {
        communityId,
        spaceId,
        status: query.status,
        page: query.page,
        pageSize: query.pageSize,
        search: query.search || undefined,
      },
      await authHeaders(),
    );
  },
  async spaceSummary(communityId: string, spaceId: string): Promise<SpaceMemberCounts> {
    const summary = await Communities.getCommunitySpaceSummary(
      { communityId, spaceId },
      await authHeaders(),
    );
    return summary.members;
  },
  async communitySummary(communityId: string): Promise<CommunitySummary> {
    return await Communities.getCommunitySummary({ communityId }, await authHeaders());
  },
  async moderationSummary(): Promise<ModerationSummary> {
    return await Communities.getModerationSummary(await authHeaders());
  },
  async moderationItems(
    communityId: string,
    query: ModerationItemsQuery,
  ): Promise<ModerationItemsPage> {
    const page = await Communities.listCommunityModerationItems(
      { communityId, ...query },
      await authHeaders(),
    );
    return { ...page, rows: page.rows.map(excerpted) };
  },

  // notification categories
  async communityNotificationCategories(communityId: string): Promise<NotificationCategoryList> {
    return await Notifications.getCommunityNotificationCategories(
      { communityId },
      await authHeaders(),
    );
  },
  async orgNotificationCategories(): Promise<NotificationCategoryList> {
    return await Notifications.getOrgNotificationCategories(await authHeaders());
  },
  async notificationTypes(scope: "org" | "community"): Promise<NotificationTypeInfo[]> {
    return await Notifications.listNotificationTypes({ scope }, await authHeaders());
  },
  async notificationChannels(): Promise<string[]> {
    const channels = await Notifications.listNotificationChannels(await authHeaders());
    return channels.map((c) => c.channel);
  },

  // media library (assets) — list only; uploads stay client-side
  async listAssets(params: ListParams): Promise<Paginated<Asset>> {
    return await Assets.listAssets(toQuery(params, ["kind"], SORTS.assets), await authHeaders());
  },

  // integrations
  async listAvailableIntegrations(): Promise<AvailableIntegration[]> {
    return await Integrations.listAvailableIntegrations(await authHeaders());
  },
  async listConnections(integrationIds: string[]): Promise<Paginated<IntegrationConnection>> {
    return await Integrations.listConnections(
      {
        page: 1,
        pageSize: Math.max(integrationIds.length, 1),
        sort: "integrationId",
        integrationId: integrationIds,
      },
      await authHeaders(),
    );
  },

  // automations
  async listAutomations(kind: AutomationKind, params: ListParams): Promise<Paginated<Automation>> {
    return await Automations.listAutomations(
      {
        kind,
        ...toQuery(params, ["trigger"], SORTS.automations),
        enabled: oneOf(params, "enabled"),
      },
      await authHeaders(),
    );
  },
  async listAutomationRuns(id: string, params: ListParams): Promise<AutomationRunsPage> {
    return await Automations.listAutomationRuns(
      { id, ...toQuery(params, ["status"], SORTS.runs) },
      await authHeaders(),
    );
  },
  async listWebhooks(params: ListParams): Promise<Paginated<Webhook>> {
    const { events, ...query } = toQuery(params, ["events"], SORTS.webhooks) as {
      events?: string[];
    };
    return await Automations.listWebhooks(
      {
        ...query,
        enabled: oneOf(params, "enabled"),
        event: events,
      },
      await authHeaders(),
    );
  },
  async getWebhook(id: string): Promise<Webhook> {
    return await Automations.getWebhook({ id }, await authHeaders());
  },
  async getAutomation(id: string): Promise<Automation> {
    return await Automations.getAutomation({ id }, await authHeaders());
  },
  async automationActions(): Promise<AvailableAction[]> {
    return await Automations.listAutomationActions(await authHeaders());
  },
  async automationTriggers(): Promise<AutomationTriggerInfo[]> {
    const { triggers } = await Automations.listAutomationTriggers(await authHeaders());
    return triggers;
  },

  async listApps(params: ListParams): Promise<Paginated<OrgApp>> {
    return await Apps.listApps(toQuery(params, [], SORTS.apps), await authHeaders());
  },
  async listConnectedApps(params: ListParams): Promise<Paginated<ConnectedApp>> {
    return await Access.listConnectedApps(
      toQuery(params, [], SORTS.connectedApps),
      await authHeaders(),
    );
  },
  async listApiKeys(params: ListParams): Promise<Paginated<ApiKeySummary>> {
    return await Access.listApiKeys(toQuery(params, [], SORTS.apiKeys), await authHeaders());
  },
  async listApiKeyRoles(): Promise<Paginated<ApiKeyRole>> {
    return await Access.listApiKeyRoles({ page: 1, pageSize: 20 }, await authHeaders());
  },
};

const EXCERPT_LENGTH = 600;

function excerptOf(body: string): string {
  return body.length > EXCERPT_LENGTH ? `${body.slice(0, EXCERPT_LENGTH).trimEnd()}…` : body;
}

function excerpted(item: ModerationItem): ModerationItem {
  if (item.kind === "flagged_comment") {
    return { ...item, comment: { ...item.comment, body: excerptOf(item.comment.body) } };
  }
  if (item.kind === "flagged_message") {
    return { ...item, message: { ...item.message, body: excerptOf(item.message.body) } };
  }
  return { ...item, post: { ...item.post, body: excerptOf(item.post.body) } };
}

function perRequest<T extends object>(api: T): T {
  const cached = {} as T;
  for (const [name, read] of Object.entries(api)) {
    Object.assign(cached, { [name]: cache(read.bind(cached)) });
  }
  return cached;
}

export const serverApi = perRequest(reads);
