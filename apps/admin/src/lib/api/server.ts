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
 * Each read returns the resource as the API serves it.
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
  Posts,
  Progress,
  Reporting,
  Roles,
} from "@headless-lms/sdk";

import { assetsQuery, entitlementsQuery, knownValues, toQuery } from "./shared";
import { authHeaders } from "./server-call";
import { ApiError } from "./http";
import type {
  ApiKeySummary,
  Asset,
  ConnectedApp,
  OrgApp,
  Automation,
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
  DownloadDetail,
  EnrollmentSeries,
  Entitlement,
  EventAnalytics,
  EventAttendee,
  EventItem,
  EventListItem,
  IntegrationConnection,
  ListParams,
  OrgRole,
  Person,
  RoleHolder,
  NotificationCategoryList,
  NotificationTypeInfo,
  ModuleTree,
  Overview,
  Paginated,
  CommentsPage,
  Community,
  CommunityMember,
  CommunityMemberContact,
  CommunityAnalytics,
  CommunityModeration,
  FlaggedItem,
  MessageQueueEntry,
  QueueEntry,
  QueuePage,
  QueuePerson,
  Space,
  SpaceMemberStatus,
  SpaceMembersPage,
  PersonProgress,
  Webhook,
} from "./types";
import type { PermissionDefinition } from "@/lib/permissions";
import { withMentionNames } from "@/lib/format";
import { distinctCategories } from "@/lib/categories";

const EXCERPT_LENGTH = 600;

const QUEUE_PAGE_SIZE = 20;

function excerptOf(body: string, mentions: { orgUserId: string; name: string }[]): string {
  const text = withMentionNames(body, mentions);
  return text.length > EXCERPT_LENGTH ? `${text.slice(0, EXCERPT_LENGTH).trimEnd()}…` : text;
}

function flaggedEntry(row: FlaggedItem): QueueEntry | null {
  const reasons = row.flags.map((flag) => flag.reason);
  if (row.type === "post") {
    return {
      id: row.item.id,
      status: row.item.status,
      space: row.space,
      author: personOf(row.item.author),
      title: row.item.title,
      excerpt: excerptOf(row.item.body, row.item.mentions),
      createdAt: row.item.createdAt,
      flags: reasons,
    };
  }
  if (row.type === "comment") {
    return {
      id: row.item.id,
      status: row.item.status,
      space: row.space,
      author: personOf(row.item.author),
      title: null,
      excerpt: excerptOf(row.item.body, row.item.mentions),
      createdAt: row.item.createdAt,
      flags: reasons,
    };
  }
  return null;
}

function flaggedMessage(row: FlaggedItem): MessageQueueEntry | null {
  if (row.type !== "message") return null;
  return {
    id: row.item.id,
    author: personOf(row.item.author),
    excerpt: excerptOf(row.item.body, row.item.mentions),
    createdAt: row.item.createdAt,
    flags: row.flags.map((flag) => flag.reason),
    chat: {
      id: row.chat.id,
      kind: row.chat.kind,
      locked: row.chat.lockedAt !== null,
      participantCount: row.chat.participantCount,
    },
  };
}

function personOf(person: QueuePerson | null): QueuePerson | null {
  if (!person) return null;
  return {
    firstName: person.firstName,
    lastName: person.lastName,
    displayName: person.displayName,
    image: person.image,
  };
}

const LEARNER_SORTS = ["name", "grantedAt", "lastActivityAt", "progress"] as const;

const PEOPLE_SORTS = [
  "name",
  "role",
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
    flagged: flagged === "true" ? true : flagged === "false" ? false : undefined,
  };
}

const CATEGORY_PAGE_SIZE = 100;

const EVENT_STATUSES = ["draft", "published", "canceled"] as const;
const EVENT_WHEN = ["upcoming", "past"] as const;

const RUN_SORTS = ["startedAt", "finishedAt", "status"] as const;
const RUN_STATUSES = ["running", "completed", "failed"] as const;

type AutomationRunsQuery = Omit<
  Parameters<typeof Automations.listAutomationRuns>[0],
  "automationId"
>;

function runsQuery(params: ListParams): AutomationRunsQuery {
  const sort = params.sort?.[0];
  const key = sort ? RUN_SORTS.find((known) => known === sort.id) : undefined;
  return {
    page: params.page,
    pageSize: params.pageSize,
    sort: key && sort ? (sort.desc ? `-${key}` : key) : undefined,
    status: knownValues(params, "status", RUN_STATUSES),
  };
}

function learnerSort(params: ListParams): CourseLearnerSort | undefined {
  const sort = params.sort?.[0];
  if (!sort || !LEARNER_SORTS.some((key) => key === sort.id)) return undefined;
  return `${sort.desc ? "-" : ""}${sort.id}` as CourseLearnerSort;
}

const AUTOMATION_SORTS = ["name", "trigger", "steps", "createdAt", "updatedAt"] as const;
const WEBHOOK_SORTS = ["url", "events", "createdAt", "updatedAt"] as const;

function enabledFilter(params: ListParams): boolean | undefined {
  const values = params.filters?.enabled ?? [];
  if (values.length !== 1) return undefined;
  return values[0] === "true" ? true : values[0] === "false" ? false : undefined;
}

function filterValues(params: ListParams, key: string): string[] | undefined {
  const values = params.filters?.[key];
  return values?.length ? values : undefined;
}

const CATALOG_SORTS = ["title", "slug", "status", "category", "createdAt", "updatedAt"] as const;
const BUNDLE_SORTS = ["name", "createdAt", "updatedAt"] as const;

function knownSort<Key extends string>(
  params: ListParams,
  keys: readonly Key[],
): Key | `-${Key}` | undefined {
  const sort = params.sort?.[0];
  const key = sort ? keys.find((known) => known === sort.id) : undefined;
  return key ? (sort?.desc ? `-${key}` : key) : undefined;
}

const LEARNER_STATUSES = ["active", "expired", "revoked"] as const;

function learnerStatus(params: ListParams): (typeof LEARNER_STATUSES)[number] | undefined {
  const status = params.filters?.status?.[0];
  return LEARNER_STATUSES.find((value) => value === status);
}

const reads = {
  // reporting
  async overview(): Promise<Overview> {
    return await Reporting.getOverview(await authHeaders());
  },
  async enrollmentSeries(days: number): Promise<EnrollmentSeries> {
    return await Entitlements.listEnrollmentSeries({ days }, await authHeaders());
  },
  async courseAnalytics(courseId: string): Promise<CourseAnalytics> {
    return await Progress.getCourseAnalytics({ courseId }, await authHeaders());
  },
  async courseEnrollmentSeries(courseId: string, days: number): Promise<EnrollmentSeries> {
    return await Entitlements.listEnrollmentSeries(
      { contentId: courseId, days },
      await authHeaders(),
    );
  },
  async courseLearners(courseId: string, params: ListParams): Promise<CourseLearnersPage> {
    return await Entitlements.listCourseLearners(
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
    return await Content.listCourses(
      {
        ...toQuery(params, ["status", "category"]),
        sort: knownSort(params, CATALOG_SORTS),
        permitted: true,
      },
      await authHeaders(),
    );
  },
  async courseCategories(): Promise<string[]> {
    const headers = await authHeaders();
    const rows: Course[] = [];
    for (let page = 1; ; page++) {
      const result = await Content.listCourses(
        { page, pageSize: CATEGORY_PAGE_SIZE, sort: "category", permitted: true },
        headers,
      );
      rows.push(...result.rows);
      if (result.rows.length === 0 || page * CATEGORY_PAGE_SIZE >= result.total) break;
    }
    return distinctCategories(rows);
  },
  async getCourse(id: string): Promise<Course> {
    return await Content.getCourse({ courseId: id }, await authHeaders());
  },
  async moduleTree(courseId: string): Promise<ModuleTree[]> {
    return await Content.listModules({ courseId }, await authHeaders());
  },
  async getActivity(courseId: string, activityId: string): Promise<Activity | null> {
    try {
      const activity = await Content.getActivity({ activityId }, await authHeaders());
      return activity.courseId === courseId ? activity : null;
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }
  },
  // bundles
  async listBundles(params: ListParams): Promise<Paginated<BundleRow>> {
    return await Content.listBundles(
      { ...toQuery(params, []), sort: knownSort(params, BUNDLE_SORTS) },
      await authHeaders(),
    );
  },

  // downloads
  async listDownloads(params: ListParams): Promise<Paginated<Download>> {
    return await Content.listDownloads(
      {
        ...toQuery(params, ["status", "category"]),
        sort: knownSort(params, CATALOG_SORTS),
        permitted: true,
      },
      await authHeaders(),
    );
  },
  async getDownload(downloadId: string): Promise<DownloadDetail> {
    return await Content.getDownload({ downloadId }, await authHeaders());
  },

  // events
  async listEvents(params: ListParams): Promise<Paginated<EventListItem>> {
    const sort = params.sort?.[0];
    return await Events.listEvents(
      {
        page: params.page,
        pageSize: params.pageSize,
        search: params.search || undefined,
        sort: sort
          ? (`${sort.desc ? "-" : ""}${sort.id === "title" ? "title" : "startsAt"}` as const)
          : undefined,
        status: knownValues(params, "status", EVENT_STATUSES),
        when: knownValues(params, "startsAt", EVENT_WHEN),
        permitted: true,
      },
      await authHeaders(),
    );
  },
  async getEvent(eventId: string): Promise<EventItem> {
    return await Events.getEvent({ eventId }, await authHeaders());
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
  async personProgress(orgUserId: string): Promise<PersonProgress> {
    return await Progress.getPersonProgress({ orgUserId }, await authHeaders());
  },
  async studentEntitlements(
    orgUserId: string,
    params: ListParams,
  ): Promise<Paginated<Entitlement>> {
    return await Entitlements.listEntitlements(
      { ...toQuery(params, ["status"]), orgUserId },
      await authHeaders(),
    );
  },

  // entitlements
  async listEntitlements(params: ListParams): Promise<Paginated<Entitlement>> {
    return await Entitlements.listEntitlements(
      { ...entitlementsQuery(params, Date.now()) },
      await authHeaders(),
    );
  },
  async contentEntitlements(
    contentId: string,
    params: ListParams,
  ): Promise<Paginated<Entitlement>> {
    return await Entitlements.listEntitlements(
      { ...toQuery(params, ["status"]), contentId },
      await authHeaders(),
    );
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
    return await Roles.listRoles({}, await authHeaders());
  },
  async grantableRoles(): Promise<OrgRole[]> {
    return await Roles.listRoles({ grantable: true }, await authHeaders());
  },
  async roleHolders(contentId: string, params: ListParams): Promise<Paginated<RoleHolder>> {
    return await People.listRoleHolders(
      { contentId, page: params.page, pageSize: params.pageSize },
      await authHeaders(),
    );
  },
  async permissionList(): Promise<PermissionDefinition[]> {
    return await Access.listPermissions(await authHeaders());
  },

  // communities
  async listCommunities(params: ListParams, permitted?: boolean): Promise<Paginated<Community>> {
    return await Communities.listCommunities(
      { ...toQuery(params, ["status"]), permitted },
      await authHeaders(),
    );
  },
  async getCommunity(communityId: string): Promise<Community> {
    return await Communities.getCommunity({ communityId }, await authHeaders());
  },
  async communitySpaces(communityId: string): Promise<Space[]> {
    return await Communities.listSpaces({ communityId }, await authHeaders());
  },
  async getSpace(spaceId: string): Promise<Space> {
    return await Communities.getSpace({ spaceId }, await authHeaders());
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
  async communityMemberContacts(
    communityId: string,
    params: ListParams,
  ): Promise<Paginated<CommunityMemberContact>> {
    return await Communities.listCommunityMemberContacts(
      {
        communityId,
        page: params.page,
        pageSize: params.pageSize,
        search: params.search || undefined,
      },
      await authHeaders(),
    );
  },
  async spaceMembers(
    spaceId: string,
    query: { status: SpaceMemberStatus; page: number; pageSize: number; search?: string },
  ): Promise<SpaceMembersPage> {
    return await Communities.listSpaceMemberContacts(
      {
        spaceId,
        status: query.status,
        page: query.page,
        pageSize: query.pageSize,
        search: query.search || undefined,
      },
      await authHeaders(),
    );
  },
  async pendingPostsQueue(communityId: string, page: number): Promise<QueuePage<QueueEntry>> {
    const found = await Posts.listPosts(
      { communityId, status: "pending", sort: "createdAt", page, pageSize: QUEUE_PAGE_SIZE },
      await authHeaders(),
    );
    return {
      items: found.rows.map((post) => ({
        id: post.id,
        status: post.status,
        space: post.space,
        author: personOf(post.author),
        title: post.title,
        excerpt: excerptOf(post.body, post.mentions),
        createdAt: post.createdAt,
        flags: [],
      })),
      total: found.total,
      page,
    };
  },
  async flaggedQueue(
    communityId: string,
    type: "post" | "comment",
    page: number,
  ): Promise<QueuePage<QueueEntry>> {
    const found = await Communities.listFlags(
      { communityId, type, page, pageSize: QUEUE_PAGE_SIZE },
      await authHeaders(),
    );
    return {
      items: found.rows.flatMap((row) => flaggedEntry(row) ?? []),
      total: found.total,
      page,
    };
  },
  async flaggedMessagesQueue(
    communityId: string,
    page: number,
  ): Promise<QueuePage<MessageQueueEntry>> {
    const found = await Communities.listFlags(
      { communityId, type: "message", page, pageSize: QUEUE_PAGE_SIZE },
      await authHeaders(),
    );
    return {
      items: found.rows.flatMap((row) => flaggedMessage(row) ?? []),
      total: found.total,
      page,
    };
  },
  async communityAnalytics(communityId: string): Promise<CommunityAnalytics> {
    return await Communities.getCommunityAnalytics({ communityId }, await authHeaders());
  },
  async communityModeration(communityId: string): Promise<CommunityModeration> {
    const [pending, flaggedPosts, flaggedComments, flaggedMessages] = await Promise.all([
      this.pendingPostsQueue(communityId, 1),
      this.flaggedQueue(communityId, "post", 1),
      this.flaggedQueue(communityId, "comment", 1),
      this.flaggedMessagesQueue(communityId, 1),
    ]);
    return { pending, flaggedPosts, flaggedComments, flaggedMessages };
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
    return await Assets.listAssets(assetsQuery(params), await authHeaders());
  },

  // integrations
  async listAvailableIntegrations(): Promise<AvailableIntegration[]> {
    return await Integrations.listAvailableIntegrations(await authHeaders());
  },
  async listConnections(): Promise<IntegrationConnection[]> {
    return await Integrations.listConnections(await authHeaders());
  },

  // automations
  async listAutomations(params: ListParams): Promise<Paginated<Automation>> {
    return await Automations.listAutomations(
      {
        page: params.page,
        pageSize: params.pageSize,
        search: params.search || undefined,
        enabled: enabledFilter(params),
        trigger: filterValues(params, "trigger"),
        sort: knownSort(params, AUTOMATION_SORTS),
      },
      await authHeaders(),
    );
  },
  async listAutomationRuns(id: string, params: ListParams): Promise<AutomationRunsPage> {
    return await Automations.listAutomationRuns(
      { automationId: id, ...runsQuery(params) },
      await authHeaders(),
    );
  },
  async listWebhooks(params: ListParams): Promise<Paginated<Webhook>> {
    return await Automations.listWebhooks(
      {
        page: params.page,
        pageSize: params.pageSize,
        search: params.search || undefined,
        enabled: enabledFilter(params),
        event: filterValues(params, "events"),
        sort: knownSort(params, WEBHOOK_SORTS),
      },
      await authHeaders(),
    );
  },
  async getWebhook(id: string): Promise<Webhook> {
    return await Automations.getWebhook({ webhookId: id }, await authHeaders());
  },
  async getAutomation(id: string): Promise<Automation> {
    return await Automations.getAutomation({ automationId: id }, await authHeaders());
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
};

function perRequest<T extends object>(api: T): T {
  return Object.fromEntries(
    Object.entries(api).map(([name, read]) => [name, cache(read.bind(api))]),
  ) as T;
}

export const serverApi = perRequest(reads);
