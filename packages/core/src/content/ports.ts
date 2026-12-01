import type {
  Activity,
  ActivityAsset,
  Bundle,
  BundleItem,
  Community,
  CommunityStatus,
  CommunityView,
  ContentType,
  Course,
  CourseSettings,
  CourseStatus,
  DigestSchedule,
  DmSettings,
  Download,
  DownloadAsset,
  Event,
  EventAsset,
  EventLead,
  EventSettings,
  EventStatus,
  EventView,
  Module,
  SaveActivityInput,
  Space,
  SpaceDetail,
  SpaceView,
} from './model.js';
import type {
  AddDownloadAssetInput,
  AddEventAssetInput,
  CreateEventInput,
  UpdateEventInput,
  CreateBundleInput,
  CreateCommunityInput,
  CreateCourseInput,
  CreateDownloadInput,
  CreateSpaceInput,
  PatchCommunitySettingsInput,
  SetSpaceTopicsInput,
  UpdateBundleInput,
  UpdateCommunityInput,
  UpdateCourseInput,
  UpdateDownloadInput,
  UpdateSpaceInput,
} from './types.js';
import type { Actor } from '../shared/actor.js';
import type { OutboxAppender, UnitOfWork } from '../shared/ports.js';
import type { JsonValue, SubjectRef } from '../types/index.js';

export interface ContentService
  extends
    DownloadablesService,
    CourseManagementService,
    BundlesService,
    CommunitiesService,
    EventsService {
  contentTypeOf(orgId: string, contentId: string): Promise<ContentType | null>;
  listContentTitles(
    orgId: string,
    query: { ids?: string[]; search?: string; type?: (ContentType | 'bundle')[] },
  ): Promise<{ id: string; type: ContentType | 'bundle'; title: string }[]>;
  getCourseSettings(orgId: string, courseId: string): Promise<CourseSettings | null>;
  assetsInUse(orgId: string, assetIds: string[]): Promise<string[]>;
  findBundleItems(
    orgId: string,
    query: { bundleIds?: string[]; contentIds?: string[] },
  ): Promise<BundleItem[]>;
  listCommunitiesWithBundles(
    orgIds: string[],
    query: { ids?: string[]; status?: CommunityStatus },
  ): Promise<CommunityWithBundles[]>;
}

export type CommunityWithBundles = Pick<Community, 'orgId' | 'id' | 'status'> & {
  bundleIds: string[];
};

export interface PostTopicReader {
  topicsInUse(orgId: string, spaceId: string, topicIds: string[]): Promise<string[]>;
}

export interface ItemTitle {
  title: string;
  excerpt?: string;
}

export interface ItemTitles {
  titlesFor(refs: SubjectRef[], actor: Actor): Promise<Record<string, ItemTitle>>;
}

export interface ItemTitleAccess {
  hasAccess(orgId: string, orgUserId: string, contentId: string): Promise<boolean>;
  isCommunityMember(communityId: string, actor: Actor): Promise<boolean>;
  canOpenSpace(spaceId: string, actor: Actor): Promise<boolean>;
}

export interface LibraryAssetRef {
  id: string;
  contentId: string | null;
}

export interface ContentAssetReader {
  libraryAssetsFor(orgId: string, assetIds: string[]): Promise<LibraryAssetRef[]>;
}

export interface CommunityReader {
  lookupSpace(orgId: string, spaceId: string): Promise<SpaceDetail | null>;
  listSpaces(communityId: string, actor: Actor): Promise<SpaceView[]>;
  getDmSettings(communityId: string, actor: Actor): Promise<DmSettings | null>;
}

export interface CommunityDigest {
  orgId: string;
  communityId: string;
  digest: DigestSchedule;
}

export interface CommunitiesService extends CommunityReader {
  findCommunity(id: string, actor: Actor): Promise<CommunityView | null>;
  communitiesWithDigest(): Promise<CommunityDigest[]>;
  listCommunitiesById(ids: string[], actor: Actor): Promise<Community[]>;
  createCommunity(input: CreateCommunityInput, actor: Actor): Promise<string>;
  updateCommunity(id: string, patch: UpdateCommunityInput, actor: Actor): Promise<void>;
  deleteCommunity(id: string, actor: Actor): Promise<void>;

  createSpace(communityId: string, input: CreateSpaceInput, actor: Actor): Promise<string>;
  updateSpace(
    communityId: string,
    spaceId: string,
    patch: UpdateSpaceInput,
    actor: Actor,
  ): Promise<void>;
  deleteSpace(communityId: string, spaceId: string, actor: Actor): Promise<void>;
  reorderSpaces(communityId: string, orderedIds: string[], actor: Actor): Promise<void>;
  setSpaceTopics(
    communityId: string,
    spaceId: string,
    input: SetSpaceTopicsInput,
    actor: Actor,
  ): Promise<void>;
  addSpaceLink(
    communityId: string,
    spaceId: string,
    contentId: string,
    actor: Actor,
  ): Promise<void>;
  removeSpaceLink(
    communityId: string,
    spaceId: string,
    linkId: string,
    actor: Actor,
  ): Promise<void>;
  reorderSpaceLinks(
    communityId: string,
    spaceId: string,
    orderedIds: string[],
    actor: Actor,
  ): Promise<void>;
}

export interface ActivityCourseStructure {
  courseId: string;
  courseStatus: CourseStatus;
  completion: JsonValue | null;
  modules: { id: string; activityIds: string[] }[];
}

export interface CourseManagementService {
  findCourse(id: string, actor: Actor): Promise<Course | null>;
  createCourse(input: CreateCourseInput, actor: Actor): Promise<Course>;
  /** @throws NotFoundError when no course with this id exists in the org. */
  updateCourse(id: string, patch: UpdateCourseInput, actor: Actor): Promise<Course>;
  /** @throws NotFoundError when no course with this id exists in the org. */
  deleteCourse(id: string, actor: Actor): Promise<void>;

  listCourseModules(courseId: string, actor: Actor): Promise<Module[]>;
  listCourseActivities(courseId: string, actor: Actor): Promise<Activity[]>;
  listActivityOutline(
    filter: { courseIds?: string[]; ids?: string[] },
    settingsKeys: string[],
    actor: Actor,
  ): Promise<Activity[]>;
  getActivity(activityId: string, actor: Actor): Promise<Activity | null>;
  findActivityCourseStructure(
    activityId: string,
    actor: Actor,
  ): Promise<ActivityCourseStructure | null>;
  getModule(moduleId: string, actor: Actor): Promise<Module | null>;
  reorderModules(courseId: string, orderedIds: string[], actor: Actor): Promise<void>;
  createModule(courseId: string, title: string, actor: Actor): Promise<Module>;
  /** @throws NotFoundError when no such module exists in this course. */
  updateModule(courseId: string, moduleId: string, title: string, actor: Actor): Promise<Module>;
  /** @throws NotFoundError when no such module exists in this course. */
  deleteModule(courseId: string, moduleId: string, actor: Actor): Promise<void>;
  /** @throws NotFoundError when no such module exists in this course. */
  reorderActivities(
    courseId: string,
    moduleId: string,
    orderedIds: string[],
    actor: Actor,
  ): Promise<void>;
  /** @throws NotFoundError when the module — or, on update, the activity — does not exist. */
  saveActivity(
    courseId: string,
    moduleId: string,
    input: SaveActivityInput,
    activityId: string | null,
    actor: Actor,
  ): Promise<Activity>;
  /** @throws NotFoundError when no such activity exists in this module. */
  deleteActivity(
    courseId: string,
    moduleId: string,
    activityId: string,
    actor: Actor,
  ): Promise<void>;
}

export interface DownloadablesService {
  findDownload(id: string, actor: Actor): Promise<Download | null>;
  createDownload(input: CreateDownloadInput, actor: Actor): Promise<Download>;
  /** @throws NotFoundError when no download with this id exists in the org. */
  updateDownload(id: string, patch: UpdateDownloadInput, actor: Actor): Promise<Download>;
  /** @throws NotFoundError when no download with this id exists in the org. */
  removeDownload(id: string, actor: Actor): Promise<void>;

  addDownloadAsset(downloadId: string, input: AddDownloadAssetInput, actor: Actor): Promise<void>;
  removeDownloadAsset(downloadId: string, assetId: string, actor: Actor): Promise<void>;
  renameDownloadAsset(
    downloadId: string,
    assetId: string,
    displayName: string | null,
    actor: Actor,
  ): Promise<void>;
  /** @throws ConflictError when assetIds is not exactly the download's current asset set. */
  reorderDownloadAssets(downloadId: string, assetIds: string[], actor: Actor): Promise<void>;
}

export interface EventsService {
  findEvent(id: string, actor: Actor): Promise<EventView | null>;
  lookupEvent(orgId: string, eventId: string): Promise<Event | null>;
  createEvent(input: CreateEventInput, actor: Actor): Promise<string>;
  updateEvent(id: string, patch: UpdateEventInput, actor: Actor): Promise<void>;
  cancelEvent(id: string, actor: Actor): Promise<void>;
  deleteEvent(id: string, actor: Actor): Promise<void>;
  startingSoon(orgId: string, eventId: string, lead: EventLead, now: Date): Promise<void>;

  addEventAsset(eventId: string, input: AddEventAssetInput, actor: Actor): Promise<void>;
  removeEventAsset(eventId: string, assetId: string, actor: Actor): Promise<void>;
  renameEventAsset(
    eventId: string,
    assetId: string,
    displayName: string | null,
    actor: Actor,
  ): Promise<void>;
  reorderEventAssets(eventId: string, assetIds: string[], actor: Actor): Promise<void>;
}

export type EventPatch = Omit<UpdateEventInput, 'status' | 'settings'> & { status?: EventStatus };

export interface BundlesService {
  findBundle(id: string, actor: Actor): Promise<Bundle | null>;
  /** Bundle and its initial items are created together, or not at all.
   *  @throws NotFoundError when an initial content id does not exist in the org. */
  createBundle(input: CreateBundleInput, actor: Actor): Promise<Bundle>;
  /** @throws NotFoundError when no bundle with this id exists in the org. */
  updateBundle(id: string, patch: UpdateBundleInput, actor: Actor): Promise<Bundle>;
  /** @throws NotFoundError when no bundle with this id exists in the org. */
  deleteBundle(id: string, actor: Actor): Promise<void>;

  listBundleItems(bundleId: string, actor: Actor): Promise<BundleItem[]>;
  /** @throws NotFoundError when the bundle — or the content — does not exist in the org. */
  addBundleItem(bundleId: string, contentId: string, actor: Actor): Promise<void>;
  /** @throws NotFoundError when no bundle with this id exists in the org. */
  removeBundleItem(bundleId: string, contentId: string, actor: Actor): Promise<void>;
}

export interface ContentRepository {
  contentTypeOf(orgId: string, contentId: string): Promise<ContentType | null>;
  assetsInUse(orgId: string, assetIds: string[]): Promise<string[]>;
  listContentTitles(
    orgId: string,
    query: { ids?: string[]; search?: string; type?: (ContentType | 'bundle')[] },
  ): Promise<{ id: string; type: ContentType | 'bundle'; title: string }[]>;
  findSettings(orgId: string, scopeId: string): Promise<Record<string, unknown> | null>;
  patchSettings(
    orgId: string,
    scopeId: string,
    patch: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  findCourseById(orgId: string, id: string): Promise<Course | null>;
  createCourse(orgId: string, input: CreateCourseInput, slug: string): Promise<Course>;
  updateCourse(orgId: string, id: string, patch: UpdateCourseInput): Promise<Course | null>;
  patchCourseSettings(
    orgId: string,
    id: string,
    value: Partial<CourseSettings>,
  ): Promise<CourseSettings>;
  deleteCourse(orgId: string, id: string): Promise<boolean>;

  listCourseModules(orgId: string, courseId: string): Promise<Module[]>;
  listActivitiesForCourse(orgId: string, courseId: string): Promise<Activity[]>;
  listActivities(
    orgId: string,
    filter: { courseIds?: string[]; ids?: string[] },
    settingsKeys: string[],
  ): Promise<Activity[]>;
  listActivityAssetsForCourse(orgId: string, courseId: string): Promise<ActivityAsset[]>;
  findActivity(orgId: string, activityId: string): Promise<Activity | null>;
  findModule(orgId: string, moduleId: string): Promise<Module | null>;
  reorderModules(orgId: string, courseId: string, orderedIds: string[]): Promise<Module[]>;
  createModule(orgId: string, courseId: string, title: string): Promise<Module[]>;
  updateModule(orgId: string, courseId: string, moduleId: string, title: string): Promise<Module[]>;
  deleteModule(orgId: string, courseId: string, moduleId: string): Promise<Module[]>;
  reorderActivities(
    orgId: string,
    courseId: string,
    moduleId: string,
    orderedIds: string[],
  ): Promise<Module[]>;
  saveActivity(
    orgId: string,
    courseId: string,
    moduleId: string,
    input: SaveActivityInput,
    activityId?: string,
  ): Promise<{ modules: Module[]; activity: Activity }>;
  deleteActivity(
    orgId: string,
    courseId: string,
    moduleId: string,
    activityId: string,
  ): Promise<Module[]>;

  getDownload(orgId: string, id: string): Promise<Download | null>;
  createDownload(orgId: string, input: CreateDownloadInput, slug: string): Promise<Download>;
  updateDownload(orgId: string, id: string, patch: UpdateDownloadInput): Promise<Download | null>;
  deleteDownload(orgId: string, id: string): Promise<boolean>;

  listDownloadAssets(orgId: string, downloadId: string): Promise<DownloadAsset[]>;
  addDownloadAsset(
    orgId: string,
    downloadId: string,
    input: AddDownloadAssetInput,
  ): Promise<DownloadAsset[]>;
  removeDownloadAsset(orgId: string, downloadId: string, assetId: string): Promise<DownloadAsset[]>;
  renameDownloadAsset(
    orgId: string,
    downloadId: string,
    assetId: string,
    displayName: string | null,
  ): Promise<DownloadAsset[]>;
  reorderDownloadAssets(
    orgId: string,
    downloadId: string,
    assetIds: string[],
  ): Promise<DownloadAsset[]>;

  findEventById(orgId: string, id: string): Promise<Event | null>;
  createEvent(orgId: string, input: Omit<CreateEventInput, 'settings'>): Promise<Event>;
  updateEvent(orgId: string, id: string, patch: EventPatch): Promise<Event | null>;
  patchEventSettings(
    orgId: string,
    id: string,
    value: Partial<EventSettings>,
  ): Promise<EventSettings>;
  deleteEvent(orgId: string, id: string): Promise<boolean>;
  deleteEventSettings(orgId: string, id: string): Promise<void>;

  listEventAssets(orgId: string, eventId: string): Promise<EventAsset[]>;
  addEventAsset(orgId: string, eventId: string, input: AddEventAssetInput): Promise<EventAsset[]>;
  removeEventAsset(orgId: string, eventId: string, assetId: string): Promise<EventAsset[]>;
  renameEventAsset(
    orgId: string,
    eventId: string,
    assetId: string,
    displayName: string | null,
  ): Promise<EventAsset[]>;
  reorderEventAssets(orgId: string, eventId: string, assetIds: string[]): Promise<EventAsset[]>;

  findBundleById(orgId: string, id: string): Promise<Bundle | null>;
  createBundle(orgId: string, input: CreateBundleInput): Promise<Bundle>;
  updateBundle(orgId: string, id: string, patch: UpdateBundleInput): Promise<Bundle | null>;
  deleteBundle(orgId: string, id: string): Promise<boolean>;

  listBundleItems(orgId: string, bundleId: string): Promise<BundleItem[]>;
  findBundleItems(
    orgId: string,
    query: { bundleIds?: string[]; contentIds?: string[] },
  ): Promise<BundleItem[]>;
  listCommunitiesWithBundles(
    orgIds: string[],
    query: { ids?: string[]; status?: CommunityStatus },
  ): Promise<CommunityWithBundles[]>;
  /** Content already in the bundle is left as it is — adding twice is a no-op. */
  addBundleItem(orgId: string, bundleId: string, contentId: string): Promise<BundleItem[]>;
  removeBundleItem(orgId: string, bundleId: string, contentId: string): Promise<BundleItem[]>;

  findCommunityById(orgId: string, id: string): Promise<Community | null>;
  findCommunitiesByIds(orgId: string, ids: string[]): Promise<Community[]>;
  communitiesWithDigest(): Promise<CommunityDigest[]>;
  createCommunity(orgId: string, input: CreateCommunityInput, slug: string): Promise<Community>;
  updateCommunity(
    orgId: string,
    id: string,
    patch: Omit<UpdateCommunityInput, 'settings'>,
  ): Promise<Community | null>;
  patchCommunitySettings(
    orgId: string,
    id: string,
    patch: PatchCommunitySettingsInput,
  ): Promise<Community | null>;
  deleteCommunity(orgId: string, id: string): Promise<boolean>;
  deleteCommunitySettings(orgId: string, id: string): Promise<void>;

  listSpaces(orgId: string, communityId: string): Promise<SpaceDetail[]>;
  findSpace(orgId: string, spaceId: string): Promise<SpaceDetail | null>;
  lockSpace(orgId: string, spaceId: string): Promise<Space | null>;
  createSpace(orgId: string, communityId: string, input: CreateSpaceInput): Promise<SpaceDetail>;
  updateSpace(
    orgId: string,
    communityId: string,
    spaceId: string,
    patch: UpdateSpaceInput,
  ): Promise<SpaceDetail | null>;
  deleteSpace(orgId: string, communityId: string, spaceId: string): Promise<boolean>;
  reorderSpaces(orgId: string, communityId: string, orderedIds: string[]): Promise<SpaceDetail[]>;
  setSpaceTopics(orgId: string, spaceId: string, input: SetSpaceTopicsInput): Promise<SpaceDetail>;
  addSpaceLink(orgId: string, spaceId: string, contentId: string): Promise<SpaceDetail>;
  removeSpaceLink(orgId: string, spaceId: string, linkId: string): Promise<SpaceDetail>;
  reorderSpaceLinks(orgId: string, spaceId: string, orderedIds: string[]): Promise<SpaceDetail>;
  spacesLinkingContent(orgId: string, contentId: string): Promise<string[]>;
}

export interface ContentTxScope {
  content: ContentRepository;
  outbox: OutboxAppender;
}

export type ContentUnitOfWork = UnitOfWork<ContentTxScope>;
