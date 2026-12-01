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
 * The API serves bare model rows; every display shape the dashboard needs —
 * the module→activity tree, entitlement rows joined with student identity and
 * content titles, download assets joined with file metadata — is composed here
 * from multiple bare reads (see lib/api/compose).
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
} from "@headless-lms/sdk";

import { toQuery } from "./shared";
import { buildModuleTree, entitlementStatusOf } from "./compose";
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
  CourseLearnerSort,
  CourseLearnersPage,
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
  OrgRole,
  Person,
  RoleHolder,
  NotificationCategoryList,
  NotificationTypeInfo,
  ModuleTree,
  OverviewStats,
  Paginated,
  CommentsPage,
  Community,
  CommunityMember,
  CommunityModeration,
  QueuePerson,
  Space,
  SpaceMemberStatus,
  SpaceRosterPage,
  StudentAnalytics,
  Webhook,
} from "./types";
import type { PermissionDefinition } from "@/lib/permissions";

function entitlementOf(grant: EntitlementGrant): Entitlement {
  return {
    ...grant,
    status: entitlementStatusOf(grant),
    content: { id: grant.contentId ?? grant.bundleId ?? grant.id, ...grant.target },
  };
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

const ROLE_HOLDERS_PAGE_SIZE = 100;

const EXCERPT_LENGTH = 600;

function excerptOf(body: string): string {
  return body.length > EXCERPT_LENGTH ? `${body.slice(0, EXCERPT_LENGTH).trimEnd()}…` : body;
}

function personOf(person: QueuePerson): QueuePerson {
  return {
    firstName: person.firstName,
    lastName: person.lastName,
    displayName: person.displayName,
    imageUrl: person.imageUrl,
    image: person.image,
  };
}

const LEARNER_SORTS = ["name", "grantedAt", "lastActivityAt", "progress"] as const;

const PEOPLE_SORTS = [
  "name",
  "status",
  "joinedAt",
  "invitedAt",
  "entitlementCount",
  "avgProgress",
  "lastActiveAt",
] as const;

type PeopleQuery = NonNullable<Parameters<typeof People.listPeople>[0]>;

function peopleQuery(params: ListParams): PeopleQuery {
  const sort = params.sort?.[0];
  const key = sort ? PEOPLE_SORTS.find((known) => known === sort.id) : undefined;
  return {
    page: params.page,
    pageSize: params.pageSize,
    search: params.search || undefined,
    sort: key && sort ? (sort.desc ? `-${key}` : key) : undefined,
  };
}

const COMMENT_SORTS = ["createdAt", "updatedAt", "status", "title"] as const;
const COMMENT_STATUSES = ["pending", "published", "removed"] as const;

type CommentsQuery = NonNullable<Parameters<typeof Discussion.listComments>[0]>;

function commentsQuery(params: ListParams): CommentsQuery {
  const sort = params.sort?.[0];
  const key = sort ? COMMENT_SORTS.find((known) => known === sort.id) : undefined;
  const status = params.filters?.status?.[0];
  const flagged = params.filters?.flagged?.[0];
  return {
    page: params.page,
    pageSize: params.pageSize,
    search: params.search || undefined,
    sort: key && sort ? (sort.desc ? `-${key}` : key) : undefined,
    status: COMMENT_STATUSES.find((known) => known === status),
    flagged: flagged === "true" || flagged === "false" ? flagged : undefined,
  };
}

function learnerSort(params: ListParams): CourseLearnerSort | undefined {
  const sort = params.sort?.[0];
  if (!sort || !LEARNER_SORTS.some((key) => key === sort.id)) return undefined;
  return `${sort.desc ? "-" : ""}${sort.id}` as CourseLearnerSort;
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
        sort: learnerSort(params),
      },
      await authHeaders(),
    );
  },

  // courses
  async listCourses(params: ListParams): Promise<Paginated<Course>> {
    return await Content.listCourses(toQuery(params, ["status", "category"]), await authHeaders());
  },
  async getCourse(id: string): Promise<Course> {
    return await Content.getCourse({ id }, await authHeaders());
  },
  async moduleTree(courseId: string): Promise<ModuleTree[]> {
    const headers = await authHeaders();
    const [modules, activities] = await Promise.all([
      Content.listModules({ courseId }, headers),
      Content.listActivityOutline({ courseId, keys: "title,published" }, headers),
    ]);
    return buildModuleTree(modules, activities);
  },
  async getActivity(courseId: string, activityId: string): Promise<Activity | null> {
    try {
      return await Content.getActivity({ courseId, activityId }, await authHeaders());
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }
  },
  // bundles
  /** Rows joined with their item contentIds — count column + edit-dialog seed. */
  async listBundles(params: ListParams): Promise<Paginated<BundleRow>> {
    const page = await Content.listBundles(toQuery(params, []), await authHeaders());
    return {
      ...page,
      rows: page.rows.map((b) => ({ ...b, contentIds: b.items.map((item) => item.contentId) })),
    };
  },

  // downloads
  async listDownloads(params: ListParams): Promise<Paginated<Download>> {
    return await Content.listDownloads(
      toQuery(params, ["status", "category"]),
      await authHeaders(),
    );
  },
  async getDownload(downloadId: string): Promise<Download> {
    return await Content.getDownload({ downloadId }, await authHeaders());
  },
  async listDownloadAssets(downloadId: string): Promise<DownloadAsset[]> {
    return await Content.listDownloadAssets({ downloadId }, await authHeaders());
  },
  /** Header stats for one download, composed from its assets + grants. */
  async downloadStats(
    downloadId: string,
    withGrants: boolean,
  ): Promise<{ assetCount: number; totalSize: number; entitledCount: number | null }> {
    const [assets, entitled] = await Promise.all([
      this.listDownloadAssets(downloadId),
      withGrants
        ? Entitlements.listEntitlements(
            { contentId: downloadId, status: "active", page: 1, pageSize: 1 },
            await authHeaders(),
          )
        : Promise.resolve(null),
    ]);
    return {
      assetCount: assets.length,
      totalSize: assets.reduce((sum, a) => sum + a.size, 0),
      entitledCount: entitled?.total ?? null,
    };
  },

  // events
  async listEvents(params: ListParams): Promise<Paginated<EventItem>> {
    const sort = params.sort?.[0];
    const status = params.filters?.status?.[0];
    return await Events.listEvents(
      {
        page: params.page,
        pageSize: params.pageSize,
        search: params.search || undefined,
        sort: sort
          ? (`${sort.desc ? "-" : ""}${sort.id === "title" ? "title" : "startsAt"}` as const)
          : undefined,
        status:
          status === "draft" || status === "published" || status === "canceled"
            ? status
            : undefined,
        ...eventRange(params.filters?.startsAt?.[0]),
      },
      await authHeaders(),
    );
  },
  async getEvent(eventId: string): Promise<EventItem> {
    return await Events.getEvent({ eventId }, await authHeaders());
  },
  async listEventAssets(eventId: string): Promise<EventFile[]> {
    return await Events.listEventAssets({ eventId }, await authHeaders());
  },
  async eventAttendees(eventId: string, params: ListParams): Promise<Paginated<EventAttendee>> {
    return await Events.listEventAttendees(
      { eventId, page: params.page, pageSize: params.pageSize },
      await authHeaders(),
    );
  },
  async eventAnalytics(eventId: string): Promise<EventAnalytics> {
    return await Events.getEventAnalytics({ eventId }, await authHeaders());
  },

  // people
  async listPeople(
    params: ListParams,
    filter: Pick<PeopleQuery, "orgRole" | "status" | "team"> = {},
  ): Promise<Paginated<Person>> {
    return await People.listPeople({ ...peopleQuery(params), ...filter }, await authHeaders());
  },
  async getPerson(orgUserId: string): Promise<Person> {
    return await People.getPerson({ orgUserId }, await authHeaders());
  },
  async studentAnalytics(id: string): Promise<StudentAnalytics> {
    return await Reporting.getStudentAnalytics({ id }, await authHeaders());
  },
  async studentEntitlements(
    orgUserId: string,
    params: ListParams,
  ): Promise<Paginated<Entitlement>> {
    const page = await Entitlements.listEntitlements(
      { ...toQuery(params, ["status"]), orgUserId },
      await authHeaders(),
    );
    return entitlementPage(page);
  },

  // entitlements
  async listEntitlements(params: ListParams): Promise<Paginated<Entitlement>> {
    const page = await Entitlements.listEntitlements(
      toQuery(params, ["status", "source"]),
      await authHeaders(),
    );
    return entitlementPage(page);
  },
  async contentEntitlements(
    contentId: string,
    params: ListParams,
  ): Promise<Paginated<Entitlement>> {
    const page = await Entitlements.listEntitlements(
      { ...toQuery(params, ["status"]), contentId },
      await authHeaders(),
    );
    return entitlementPage(page);
  },

  // discussion (the comment list; settings ride on the course payload)
  /** The staff comment list, scoped to one course. `status` and `flagged` are
   *  the two facets the Comments tab exposes. */
  async listComments(courseId: string, params: ListParams): Promise<CommentsPage> {
    return await Discussion.listComments(
      { ...commentsQuery(params), courseId },
      await authHeaders(),
    );
  },

  // roles
  async listRoles(): Promise<OrgRole[]> {
    return await Roles.listRoles(await authHeaders());
  },
  async roleHolders(contentId: string): Promise<Paginated<RoleHolder>> {
    return await People.listRoleHolders(
      { contentId, page: 1, pageSize: ROLE_HOLDERS_PAGE_SIZE },
      await authHeaders(),
    );
  },
  async permissionList(): Promise<PermissionDefinition[]> {
    return await Access.listPermissions(await authHeaders());
  },

  // communities
  async listCommunities(params: ListParams): Promise<Paginated<Community>> {
    return await Communities.listCommunities(toQuery(params, ["status"]), await authHeaders());
  },
  async getCommunity(communityId: string): Promise<Community> {
    return await Communities.getCommunity({ communityId }, await authHeaders());
  },
  async isCommunityMember(communityId: string): Promise<boolean> {
    try {
      await Communities.getMemberCommunityHome({ communityId }, await authHeaders());
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return false;
      throw err;
    }
  },
  async communitySpaces(communityId: string): Promise<Space[]> {
    return await Communities.listCommunitySpaces({ communityId }, await authHeaders());
  },
  async getSpace(communityId: string, spaceId: string): Promise<Space> {
    return await Communities.getSpace({ communityId, spaceId }, await authHeaders());
  },
  async communityMemberCount(communityId: string): Promise<number> {
    const page = await Communities.listCommunityMembers(
      { communityId, page: 1, pageSize: 1 },
      await authHeaders(),
    );
    return page.total;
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
      },
      await authHeaders(),
    );
  },
  async spaceRoster(
    communityId: string,
    spaceId: string,
    query: { status: SpaceMemberStatus; page: number; pageSize: number; search?: string },
  ): Promise<SpaceRosterPage> {
    return await Communities.listCommunitySpaceRoster(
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
  async communityModeration(
    communityId: string,
    spaces: { id: string; name: string }[],
    limit: number,
  ): Promise<CommunityModeration> {
    const headers = await authHeaders();
    const [queue, messages] = await Promise.all([
      Communities.getCommunityQueue({ communityId, limit }, headers),
      Communities.getCommunityMessageQueue({ communityId }, headers),
    ]);
    const spaceById = new Map(
      spaces.map((space) => [space.id, { id: space.id, name: space.name }]),
    );
    const spaceOf = (spaceId: string) => spaceById.get(spaceId) ?? { id: spaceId, name: "Space" };
    const postById = new Map(queue.flaggedPosts.map((post) => [post.id, post]));
    const flagsByPost = Map.groupBy(queue.flags, (flag) => flag.postId);
    const flagsByComment = Map.groupBy(queue.commentFlags, (flag) => flag.comment.id);
    const totals = queue.counts.reduce(
      (sum, c) => ({
        pending: sum.pending + c.pending,
        flaggedPosts: sum.flaggedPosts + c.flaggedPosts,
        flaggedComments: sum.flaggedComments + c.flaggedComments,
      }),
      { pending: 0, flaggedPosts: 0, flaggedComments: 0 },
    );
    return {
      pending: queue.pending.map((post) => ({
        id: post.id,
        space: spaceOf(post.spaceId),
        author: personOf(post.author),
        title: post.title,
        excerpt: excerptOf(post.body),
        createdAt: post.createdAt,
        flags: [],
      })),
      flaggedPosts: [...flagsByPost].flatMap(([postId, flags]) => {
        const post = postById.get(postId);
        return post
          ? [
              {
                id: post.id,
                space: spaceOf(post.spaceId),
                author: personOf(post.author),
                title: post.title,
                excerpt: excerptOf(post.body),
                createdAt: post.createdAt,
                flags: flags.map((flag) => flag.reason),
              },
            ]
          : [];
      }),
      flaggedComments: [...flagsByComment].map(([, flags]) => ({
        id: flags[0].comment.id,
        space: spaceOf(flags[0].comment.spaceId),
        author: personOf(flags[0].comment.author),
        title: null,
        excerpt: excerptOf(flags[0].comment.body),
        createdAt: null,
        flags: flags.map((flag) => flag.reason),
      })),
      totals,
      limit,
      messages: messages.entries,
    };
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
    return await Assets.listAssets(toQuery(params, ["kind"]), await authHeaders());
  },

  // integrations
  async listAvailableIntegrations(): Promise<AvailableIntegration[]> {
    return await Integrations.listAvailableIntegrations(await authHeaders());
  },
  async listConnections(): Promise<IntegrationConnection[]> {
    return await Integrations.listConnections(await authHeaders());
  },

  // automations
  async listAutomations(kind?: AutomationKind): Promise<Automation[]> {
    return await Automations.listAutomations({ kind }, await authHeaders());
  },
  async listAutomationRuns(id: string, params: ListParams): Promise<AutomationRunsPage> {
    return await Automations.listAutomationRuns(
      { id, ...toQuery(params, ["status"]) },
      await authHeaders(),
    );
  },
  async listWebhooks(): Promise<Webhook[]> {
    return await Automations.listWebhooks(await authHeaders());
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

  async listApps(): Promise<OrgApp[]> {
    return await Apps.listApps(await authHeaders());
  },
  async listConnectedApps(): Promise<ConnectedApp[]> {
    return await Access.listConnectedApps(await authHeaders());
  },
  async listApiKeys(): Promise<ApiKeySummary[]> {
    return await Access.listApiKeys(await authHeaders());
  },
  async listApiKeyRoles(): Promise<ApiKeyRole[]> {
    return await Access.listApiKeyRoles(await authHeaders());
  },
};

function perRequest<T extends object>(api: T): T {
  return Object.fromEntries(
    Object.entries(api).map(([name, read]) => [name, cache(read.bind(api))]),
  ) as T;
}

export const serverApi = perRequest(reads);
