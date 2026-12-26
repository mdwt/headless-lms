import type {
  Activity,
  Bundle,
  BundleItem,
  CommunityStatus,
  ContentType,
  Course,
  CourseSettings,
  DmSettings,
  Download,
  Event,
  EventLead,
  Module,
  SaveActivityInput,
  UpdateActivityInput,
  Space,
  SpaceAggregate,
  SpaceSettings,
} from './model.js';
import type {
  ActivityCourseStructure,
  BundlesService,
  CommunitiesService,
  CommunityDigest,
  CommunityWithBundles,
  CourseManagementService,
  ContentAssetReader,
  ContentRepository,
  ContentUnitOfWork,
  DownloadablesService,
  EventsService,
  LibraryAssetRef,
  PostTopicReader,
} from './ports.js';
import type {
  AddDownloadAssetInput,
  AddEventAssetInput,
  CreateBundleInput,
  CreateCommunityInput,
  CreateCourseInput,
  CreateDownloadInput,
  CreateEventInput,
  CreateSpaceInput,
  SetSpaceTopicsInput,
  UpdateBundleInput,
  UpdateCommunityInput,
  UpdateCourseInput,
  UpdateDownloadInput,
  UpdateEventInput,
  UpdateSpaceInput,
} from './types.js';
import { isDeepStrictEqual } from 'node:util';
import { contentEvents } from './events.js';
import { EVENT_LEADS, EVENT_STARTING_SOON_JOB } from './jobs.js';
import type { Actor } from '../shared/actor.js';
import type { AssetFiles } from '../assets/index.js';
import type { Logger, NewDomainEvent, Scheduler } from '../shared/ports.js';
import {
  ConflictError,
  ForbiddenError,
  InvalidInputError,
  NotFoundError,
} from '../shared/errors.js';
import { noopLogger } from '../shared/logger.js';
import { spaceSettingsDefaults } from '../types/schemas/content.js';
import type { AssetUse, EventMetadata, JsonValue, Permission } from '../types/index.js';

/** URL-safe slug derived from a title. Domain rule owned by the service. */
function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

export type ContentServiceParams = {
  repo: ContentRepository;
  uow: ContentUnitOfWork;
  libraryAssets: ContentAssetReader;
  files: Pick<AssetFiles, 'readyFiles' | 'syncPublicImages'>;
  scheduler: Pick<Scheduler, 'at' | 'cancel'>;
  postTopics: () => PostTopicReader;
  logger?: Logger;
};

function isPublishedActivity(settings: unknown): boolean {
  return (settings as { published?: unknown } | null)?.published !== false;
}

function completionSetting(settings: unknown): JsonValue | null {
  return (settings as { completion?: JsonValue } | null)?.completion ?? null;
}

function actorMetadata(actor: Actor): { actorId: string } {
  return { actorId: actor.id };
}

const TOPIC_IN_USE = 'A topic used by a post cannot be removed';

function eventChange(actor: Actor, previous: Event, next: Event): EventMetadata {
  return {
    actorId: actor.id,
    previousStatus: previous.status,
    previousType: previous.settings.type,
    previousStartsAt: previous.startsAt.toISOString(),
    previousEndsAt: previous.endsAt.toISOString(),
    locationChanged: !isDeepStrictEqual(previous.location, next.location),
  };
}

function assertEventTimes(startsAt: Date, endsAt: Date): void {
  if (endsAt.getTime() <= startsAt.getTime()) {
    throw new InvalidInputError('An event must end after it starts');
  }
}

function startingSoonKey(eventId: string, lead: EventLead): string {
  return `${eventId}:${lead}`;
}

const EVENT_LEAD_KEYS = Object.keys(EVENT_LEADS) as EventLead[];

type WithThumbnail = {
  orgId: string;
  id: string;
  type: 'course' | 'download' | 'community' | 'event';
  status: string;
  thumbnailAssetId: string | null;
};

function shownPublicly(item: Pick<WithThumbnail, 'type' | 'status'>): boolean {
  return item.status === 'published' || (item.type === 'event' && item.status === 'canceled');
}

function spaceImageIds(space: Space): string[] {
  return [space.coverAssetId, space.backgroundAssetId, space.iconAssetId].filter(
    (id): id is string => id !== null,
  );
}

function isProcessingVideo(asset: LibraryAssetRef): boolean {
  return asset.kind === 'video' && asset.status === 'processing';
}

function sameIdSet(current: string[], requested: string[]): boolean {
  if (current.length !== requested.length) {
    return false;
  }
  const have = new Set(current);
  return requested.every((id) => have.has(id)) && new Set(requested).size === requested.length;
}

export class ContentService
  implements
    CourseManagementService,
    DownloadablesService,
    BundlesService,
    CommunitiesService,
    EventsService
{
  private readonly repo: ContentRepository;
  private readonly uow: ContentUnitOfWork;
  private readonly libraryAssets: ContentAssetReader;
  private readonly files: Pick<AssetFiles, 'readyFiles' | 'syncPublicImages'>;
  private readonly scheduler: Pick<Scheduler, 'at' | 'cancel'>;
  private readonly postTopics: () => PostTopicReader;
  private readonly logger: Logger;

  constructor(params: ContentServiceParams) {
    this.repo = params.repo;
    this.uow = params.uow;
    this.libraryAssets = params.libraryAssets;
    this.files = params.files;
    this.scheduler = params.scheduler;
    this.postTopics = params.postTopics;
    this.logger = params.logger ?? noopLogger;
  }

  private require(actor: Actor, permission: Permission, on?: string): void {
    this.requireAny(actor, [permission], on);
  }

  private requireAny(actor: Actor, permissions: readonly Permission[], on?: string): void {
    if (!permissions.some((permission) => actor.permissions.has(permission, on))) {
      this.logger.warn('content action refused', {
        orgId: actor.orgId,
        actorId: actor.id,
        permission: permissions.join(' or '),
        contentId: on,
      });
      throw new ForbiddenError(`You need ${permissions.join(' or ')}`);
    }
  }

  private async statusChange(
    content: ContentRepository,
    actor: Actor,
    id: string,
    previous: 'draft' | 'published' | undefined,
    next: 'draft' | 'published',
  ): Promise<EventMetadata> {
    const metadata: EventMetadata = {
      ...actorMetadata(actor),
      ...(previous ? { previousStatus: previous } : {}),
    };
    if (previous === 'published' && next === 'draft') {
      await content.markUnpublished(actor.orgId, id);
    }
    if (previous === 'draft' && next === 'published') {
      const unpublishedAt = await content.unpublishedAt(actor.orgId, id);
      return unpublishedAt ? { ...metadata, unpublishedAt: unpublishedAt.toISOString() } : metadata;
    }
    return metadata;
  }

  private syncThumbnail(item: WithThumbnail): Promise<void> {
    return this.files.syncPublicImages(
      item.orgId,
      item.id,
      shownPublicly(item) && item.thumbnailAssetId ? [item.thumbnailAssetId] : [],
    );
  }

  private withdrawThumbnail(orgId: string, id: string): Promise<void> {
    return this.files.syncPublicImages(orgId, id, []);
  }

  private async communityPublished(orgId: string, communityId: string): Promise<boolean> {
    return (await this.repo.findCommunityById(orgId, communityId))?.status === 'published';
  }

  private syncSpaceImages(space: Space, published: boolean): Promise<void> {
    return this.files.syncPublicImages(
      space.orgId,
      space.id,
      published ? spaceImageIds(space) : [],
    );
  }

  private async assertAttachable(
    actor: Actor,
    itemId: string,
    requested: (string | null | undefined)[],
    attached: () => Promise<(string | null)[]>,
    user: string,
    rule: 'image' | 'lesson' | { savedFor: 'download' | 'event' },
  ): Promise<void> {
    const images = rule === 'image';
    const isLesson = rule === 'lesson';
    const ids = [...new Set(requested.filter((id): id is string => typeof id === 'string'))];
    if (ids.length === 0) {
      return;
    }
    const held = new Set(await attached());
    const added = ids.filter((id) => !held.has(id));
    const checked = images ? ids : added;
    if (checked.length === 0) {
      return;
    }
    const orgId = actor.orgId;
    const found = new Map(
      (await this.libraryAssets.libraryAssetsFor(orgId, checked))
        .filter((asset) => asset.status === 'ready' || (isLesson && isProcessingVideo(asset)))
        .map((asset) => [asset.id, asset]),
    );
    const missing = checked.filter((id) => !found.has(id));
    if (missing.length > 0) {
      this.logger.warn('library assets refused', { orgId, contentId: itemId, assetIds: missing });
      throw new ConflictError(
        `${user} can only use ready files${isLesson ? ' and processing videos' : ''} from the media library. Not available: ${missing.join(', ')}`,
      );
    }
    const notImages = images ? ids.filter((id) => found.get(id)?.kind !== 'image') : [];
    if (notImages.length > 0) {
      this.logger.warn('library assets refused — not images', {
        orgId,
        contentId: itemId,
        assetIds: notImages,
      });
      throw new ConflictError(
        `${user} can only use an image from the media library here. Not an image: ${notImages.join(', ')}`,
      );
    }
    if (typeof rule === 'object') {
      const unsavable = checked.filter((id) => found.get(id)?.downloadable !== true);
      if (unsavable.length > 0) {
        this.logger.warn('library assets refused — not downloadable', {
          orgId,
          contentId: itemId,
          assetIds: unsavable,
        });
        throw new ConflictError(
          `${user} cannot use a video that has no file to save. Upload the video for this ${rule.savedFor}. Not downloadable: ${unsavable.join(', ')}`,
        );
      }
    }
    if (added.length === 0 || actor.permissions.has('media:read')) {
      return;
    }
    const foreign = added.filter((id) => found.get(id)?.contentId !== itemId);
    if (foreign.length > 0) {
      this.logger.warn('library assets refused — not uploaded for this item', {
        orgId,
        actorId: actor.id,
        contentId: itemId,
        assetIds: foreign,
      });
      throw new ForbiddenError(
        `You need media:read to use files that were not uploaded for this item: ${foreign.join(', ')}`,
      );
    }
  }

  private async courseAssetIds(orgId: string, courseId: string): Promise<(string | null)[]> {
    const [course, links] = await Promise.all([
      this.repo.findCourseById(orgId, courseId),
      this.repo.listActivityAssetsForCourse(orgId, courseId),
    ]);
    return [course?.thumbnailAssetId ?? null, ...links.map((link) => link.assetId)];
  }

  private async downloadAssetIds(orgId: string, downloadId: string): Promise<(string | null)[]> {
    const [download, links] = await Promise.all([
      this.repo.getDownload(orgId, downloadId),
      this.repo.listDownloadAssets(orgId, downloadId),
    ]);
    return [download?.thumbnailAssetId ?? null, ...links.map((link) => link.assetId)];
  }

  private async eventAssetIds(orgId: string, eventId: string): Promise<(string | null)[]> {
    const [event, links] = await Promise.all([
      this.repo.findEventById(orgId, eventId),
      this.repo.listEventAssets(orgId, eventId),
    ]);
    if (!event) {
      throw new NotFoundError('Event', eventId);
    }
    return [event.thumbnailAssetId, ...links.map((link) => link.assetId)];
  }

  contentTypeOf(orgId: string, contentId: string): Promise<ContentType | null> {
    return this.repo.contentTypeOf(orgId, contentId);
  }

  async assetsInUse(orgId: string, assetIds: string[]): Promise<string[]> {
    return assetIds.length > 0 ? this.repo.assetsInUse(orgId, assetIds) : [];
  }

  assetUses(orgId: string, assetId: string): Promise<AssetUse[]> {
    return this.repo.assetUses(orgId, assetId);
  }

  async getCourseSettings(orgId: string, courseId: string): Promise<CourseSettings | null> {
    return (await this.repo.findCourseById(orgId, courseId))?.settings ?? null;
  }

  listContentTitles(
    orgId: string,
    query: { ids?: string[]; search?: string; type?: (ContentType | 'bundle')[] },
  ): Promise<{ id: string; type: ContentType | 'bundle'; title: string }[]> {
    return this.repo.listContentTitles(orgId, query);
  }

  async publishedAmong(orgId: string, contentIds: string[]): Promise<string[]> {
    return contentIds.length > 0 ? this.repo.publishedAmong(orgId, contentIds) : [];
  }

  async findBundleItems(
    orgId: string,
    query: { bundleIds?: string[]; contentIds?: string[] },
  ): Promise<BundleItem[]> {
    if (query.bundleIds?.length === 0 || query.contentIds?.length === 0) {
      return [];
    }
    return this.repo.findBundleItems(orgId, query);
  }

  async listCommunitiesWithBundles(
    orgIds: string[],
    query: { ids?: string[]; status?: CommunityStatus },
  ): Promise<CommunityWithBundles[]> {
    if (orgIds.length === 0 || query.ids?.length === 0) {
      return [];
    }
    return this.repo.listCommunitiesWithBundles(orgIds, query);
  }

  async createCourse(input: CreateCourseInput, actor: Actor): Promise<Course> {
    this.require(actor, 'courses:write');
    const orgId = actor.orgId;
    const course = await this.uow.run(async ({ content, outbox }) => {
      const created = await content.createCourse(orgId, input, slugify(input.title));
      await outbox.append([contentEvents.courseCreated.make({ orgId, data: created })]);
      return created;
    });
    this.logger.info('course created', {
      orgId,
      courseId: course.id,
      title: course.title,
      actorId: actor.id,
    });
    return course;
  }

  async updateCourse(id: string, patch: UpdateCourseInput, actor: Actor): Promise<Course> {
    this.require(actor, 'courses:write', id);
    const orgId = actor.orgId;
    await this.assertAttachable(
      actor,
      id,
      [patch.thumbnailAssetId],
      () => this.courseAssetIds(orgId, id),
      'A course',
      'image',
    );
    const { settings, ...fields } = patch;
    const course = await this.uow.run(async ({ content, outbox }) => {
      const previous = fields.status === undefined ? null : await content.findCourseById(orgId, id);
      const updated = await content.updateCourse(orgId, id, fields);
      if (!updated) {
        this.logger.warn('course update rejected — not found', { orgId, courseId: id });
        throw new NotFoundError('Course', id);
      }
      const course: Course = settings
        ? { ...updated, settings: await content.patchCourseSettings(orgId, id, settings) }
        : updated;
      await outbox.append([
        contentEvents.courseUpdated.make({
          orgId,
          data: course,
          metadata:
            fields.status === undefined
              ? undefined
              : await this.statusChange(content, actor, id, previous?.status, course.status),
        }),
      ]);
      return course;
    });
    this.logger.info('course updated', {
      orgId,
      courseId: id,
      fields: Object.keys(patch),
      actorId: actor.id,
    });
    await this.syncThumbnail(course);
    return course;
  }

  async deleteCourse(id: string, actor: Actor): Promise<void> {
    this.require(actor, 'courses:delete', id);
    const orgId = actor.orgId;
    await this.uow.run(async ({ content, outbox }) => {
      // Snapshot before the delete — the event carries the last known state.
      const course = await content.findCourseById(orgId, id);
      if (!course) {
        this.logger.warn('course delete rejected — not found', { orgId, courseId: id });
        throw new NotFoundError('Course', id);
      }
      const linked = await content.spacesLinkingContent(orgId, id);
      const ok = await content.deleteCourse(orgId, id);
      if (!ok) {
        throw new NotFoundError('Course', id);
      }
      await outbox.append([
        contentEvents.courseDeleted.make({ orgId, data: course }),
        ...(await this.spaceUpdates(content, orgId, linked, actor)),
      ]);
    });
    this.logger.info('course deleted', { orgId, courseId: id, actorId: actor.id });
    await this.withdrawThumbnail(orgId, id);
  }

  // --- modules & activities ------------------------------------------------

  lookupActivity(orgId: string, activityId: string): Promise<Activity | null> {
    return this.repo.findActivity(orgId, activityId);
  }
  async lessonPublished(orgId: string, activityId: string): Promise<boolean> {
    const activity = await this.repo.findActivity(orgId, activityId);
    if (!activity || !isPublishedActivity(activity.settings)) {
      return false;
    }
    return (await this.repo.findCourseById(orgId, activity.courseId))?.status === 'published';
  }
  async findActivityCourseStructure(
    activityId: string,
    actor: Actor,
  ): Promise<ActivityCourseStructure | null> {
    const orgId = actor.orgId;
    const [activity] = await this.repo.listActivities(orgId, { ids: [activityId] }, [
      'published',
      'completion',
    ]);
    if (!activity || !isPublishedActivity(activity.settings)) {
      return null;
    }
    const courseId = activity.courseId;
    this.require(actor, 'courses:read', courseId);
    const [course, modules, activities] = await Promise.all([
      this.repo.findCourseById(orgId, courseId),
      this.repo.listCourseModules(orgId, courseId),
      this.repo.listActivities(orgId, { courseIds: [courseId] }, ['published']),
    ]);
    if (!course) {
      return null;
    }
    const published = activities.filter((one) => isPublishedActivity(one.settings));
    return {
      courseId,
      courseStatus: course.status,
      completion: completionSetting(activity.settings),
      modules: modules.map((module) => ({
        id: module.id,
        activityIds: published.filter((one) => one.moduleId === module.id).map((one) => one.id),
      })),
    };
  }
  lookupModule(orgId: string, moduleId: string): Promise<Module | null> {
    return this.repo.findModule(orgId, moduleId);
  }

  async reorderModules(courseId: string, orderedIds: string[], actor: Actor): Promise<void> {
    this.require(actor, 'courses:write', courseId);
    const orgId = actor.orgId;
    const modules = await this.uow.run(async ({ content, outbox }) => {
      const reordered = await content.reorderModules(orgId, courseId, orderedIds);
      await outbox.append([contentEvents.modulesReordered.make({ orgId, data: reordered })]);
      return reordered;
    });
    this.logger.debug('modules reordered', {
      orgId,
      courseId,
      moduleIds: modules.map((m) => m.id),
    });
  }

  async createModule(courseId: string, title: string, actor: Actor): Promise<Module> {
    this.require(actor, 'courses:write', courseId);
    const orgId = actor.orgId;
    const created = await this.uow.run(async ({ content, outbox }) => {
      if (!(await content.findCourseById(orgId, courseId))) {
        this.logger.warn('module create rejected — course not found', { orgId, courseId });
        throw new NotFoundError('Course', courseId);
      }
      const all = await content.createModule(orgId, courseId, title);
      // The list is ordered by seq and the new module is appended at max(seq)+1.
      const module = all.at(-1);
      if (!module) {
        throw new Error('failed to load created module');
      }
      await outbox.append([contentEvents.moduleCreated.make({ orgId, data: module })]);
      return module;
    });
    this.logger.info('module created', {
      orgId,
      courseId,
      moduleId: created.id,
      title,
      actorId: actor.id,
    });
    return created;
  }

  private async writableModule(moduleId: string, actor: Actor): Promise<Module> {
    const module = await this.repo.findModule(actor.orgId, moduleId);
    if (!module) {
      this.logger.warn('module not found', { orgId: actor.orgId, moduleId });
      throw new NotFoundError('Module', moduleId);
    }
    this.require(actor, 'courses:write', module.courseId);
    return module;
  }

  private async writableActivity(activityId: string, actor: Actor): Promise<Activity> {
    const activity = await this.repo.findActivity(actor.orgId, activityId);
    if (!activity) {
      this.logger.warn('activity not found', { orgId: actor.orgId, activityId });
      throw new NotFoundError('Activity', activityId);
    }
    this.require(actor, 'courses:write', activity.courseId);
    return activity;
  }

  async updateModule(moduleId: string, title: string, actor: Actor): Promise<Module> {
    const { courseId } = await this.writableModule(moduleId, actor);
    const orgId = actor.orgId;
    const updated = await this.uow.run(async ({ content, outbox }) => {
      const all = await content.updateModule(orgId, courseId, moduleId, title);
      const module = all.find((m) => m.id === moduleId);
      if (!module) {
        throw new NotFoundError('Module', moduleId);
      }
      await outbox.append([contentEvents.moduleUpdated.make({ orgId, data: module })]);
      return module;
    });
    this.logger.info('module updated', { orgId, courseId, moduleId, title, actorId: actor.id });
    return updated;
  }

  async deleteModule(moduleId: string, actor: Actor): Promise<Module> {
    const module = await this.writableModule(moduleId, actor);
    const orgId = actor.orgId;
    const courseId = module.courseId;
    await this.uow.run(async ({ content, outbox }) => {
      await content.deleteModule(orgId, courseId, moduleId);
      await outbox.append([contentEvents.moduleDeleted.make({ orgId, data: module })]);
    });
    this.logger.info('module deleted', { orgId, courseId, moduleId, actorId: actor.id });
    return module;
  }

  async reorderActivities(moduleId: string, orderedIds: string[], actor: Actor): Promise<Module> {
    const { courseId } = await this.writableModule(moduleId, actor);
    const orgId = actor.orgId;
    const module = await this.uow.run(async ({ content, outbox }) => {
      const currentIds = new Set(
        (await content.listActivities(orgId, { courseIds: [courseId] }, []))
          .filter((activity) => activity.moduleId === moduleId)
          .map((activity) => activity.id),
      );
      const requestedIds = new Set(orderedIds);
      if (
        requestedIds.size !== orderedIds.length ||
        requestedIds.size !== currentIds.size ||
        !orderedIds.every((id) => currentIds.has(id))
      ) {
        this.logger.warn('activity reorder rejected — id set mismatch', {
          orgId,
          moduleId,
          orderedIds,
          currentIds: [...currentIds],
        });
        throw new ConflictError("Ordered activity ids do not match the module's activities");
      }
      const reordered = await content.reorderActivities(orgId, courseId, moduleId, orderedIds);
      const found = reordered.find((m) => m.id === moduleId);
      if (!found) {
        throw new NotFoundError('Module', moduleId);
      }
      await outbox.append([contentEvents.activitiesReordered.make({ orgId, data: found })]);
      return found;
    });
    this.logger.debug('activities reordered', { orgId, courseId, moduleId });
    return module;
  }

  async moveActivity(
    activityId: string,
    target: { moduleId: string; position: number },
    actor: Actor,
  ): Promise<Activity> {
    const activity = await this.writableActivity(activityId, actor);
    const targetModule = await this.writableModule(target.moduleId, actor);
    const orgId = actor.orgId;
    const courseId = activity.courseId;
    if (targetModule.courseId !== courseId) {
      this.logger.warn('activity move rejected — module of another course', {
        orgId,
        activityId,
        moduleId: target.moduleId,
      });
      throw new ConflictError("The module is not in the activity's course");
    }
    const moved = await this.uow.run(async ({ content, outbox }) => {
      const all = await content.moveActivity(
        orgId,
        courseId,
        activityId,
        target.moduleId,
        target.position,
      );
      const affected = [...new Set([activity.moduleId, target.moduleId])].map((id) => {
        const found = all.find((m) => m.id === id);
        if (!found) {
          throw new NotFoundError('Module', id);
        }
        return found;
      });
      await outbox.append(
        affected.map((data) => contentEvents.activitiesReordered.make({ orgId, data })),
      );
      return { ...activity, moduleId: target.moduleId };
    });
    this.logger.info('activity moved', {
      orgId,
      courseId,
      activityId,
      fromModuleId: activity.moduleId,
      toModuleId: target.moduleId,
      position: target.position,
      actorId: actor.id,
    });
    return moved;
  }

  async createActivity(
    moduleId: string,
    input: SaveActivityInput,
    actor: Actor,
  ): Promise<Activity> {
    const { courseId } = await this.writableModule(moduleId, actor);
    return this.storeActivity(courseId, moduleId, input, null, actor);
  }

  async updateActivity(
    activityId: string,
    input: UpdateActivityInput,
    actor: Actor,
  ): Promise<Activity> {
    const existing = await this.writableActivity(activityId, actor);
    return this.storeActivity(existing.courseId, existing.moduleId, input, existing, actor);
  }

  private async storeActivity(
    courseId: string,
    moduleId: string,
    input: SaveActivityInput,
    existing: Activity | null,
    actor: Actor,
  ): Promise<Activity> {
    const orgId = actor.orgId;
    await this.assertAttachable(
      actor,
      courseId,
      input.assetIds ?? [],
      () => this.courseAssetIds(orgId, courseId),
      'An activity',
      'lesson',
    );
    const wasPublished = existing ? isPublishedActivity(existing.settings) : false;
    const activity = await this.uow.run(async ({ content, outbox }) => {
      const { activity: saved } = await content.saveActivity(
        orgId,
        courseId,
        moduleId,
        input,
        existing?.id,
      );
      const events: NewDomainEvent[] = [
        existing
          ? contentEvents.activityUpdated.make({ orgId, data: saved })
          : contentEvents.activityCreated.make({ orgId, data: saved }),
      ];
      if (!wasPublished && isPublishedActivity(saved.settings)) {
        const course = await content.findCourseById(orgId, courseId);
        if (course?.status === 'published') {
          events.push(
            contentEvents.activityPublished.make({
              orgId,
              data: { activityId: saved.id, moduleId, courseId },
            }),
          );
        }
      }
      await outbox.append(events);
      return saved;
    });
    this.logger.info(existing ? 'activity updated' : 'activity created', {
      orgId,
      courseId,
      moduleId,
      activityId: activity.id,
      actorId: actor.id,
    });
    return activity;
  }

  async deleteActivity(activityId: string, actor: Actor): Promise<Activity> {
    const activity = await this.writableActivity(activityId, actor);
    const orgId = actor.orgId;
    const { courseId, moduleId } = activity;
    await this.uow.run(async ({ content, outbox }) => {
      await content.deleteActivity(orgId, courseId, moduleId, activityId);
      await outbox.append([contentEvents.activityDeleted.make({ orgId, data: activity })]);
    });
    this.logger.info('activity deleted', {
      orgId,
      courseId,
      moduleId,
      activityId,
      actorId: actor.id,
    });
    return activity;
  }

  // --- downloads ------------------------------------------------------------

  async createDownload(input: CreateDownloadInput, actor: Actor): Promise<Download> {
    this.require(actor, 'downloads:write');
    const orgId = actor.orgId;
    const download = await this.uow.run(async ({ content, outbox }) => {
      const created = await content.createDownload(orgId, input, slugify(input.title));
      await outbox.append([contentEvents.downloadCreated.make({ orgId, data: created })]);
      return created;
    });
    this.logger.info('download created', {
      orgId,
      downloadId: download.id,
      title: download.title,
      actorId: actor.id,
    });
    return download;
  }

  async updateDownload(id: string, patch: UpdateDownloadInput, actor: Actor): Promise<Download> {
    this.require(actor, 'downloads:write', id);
    const orgId = actor.orgId;
    await this.assertAttachable(
      actor,
      id,
      [patch.thumbnailAssetId],
      () => this.downloadAssetIds(orgId, id),
      'A download',
      'image',
    );
    const download = await this.uow.run(async ({ content, outbox }) => {
      const previous = patch.status === undefined ? null : await content.getDownload(orgId, id);
      const updated = await content.updateDownload(orgId, id, patch);
      if (!updated) {
        this.logger.warn('download update rejected — not found', { orgId, downloadId: id });
        throw new NotFoundError('Download', id);
      }
      await outbox.append([
        contentEvents.downloadUpdated.make({
          orgId,
          data: updated,
          metadata:
            patch.status === undefined
              ? undefined
              : await this.statusChange(content, actor, id, previous?.status, updated.status),
        }),
      ]);
      return updated;
    });
    this.logger.info('download updated', {
      orgId,
      downloadId: id,
      fields: Object.keys(patch),
      actorId: actor.id,
    });
    await this.syncThumbnail(download);
    return download;
  }

  async removeDownload(id: string, actor: Actor): Promise<void> {
    this.require(actor, 'downloads:delete', id);
    const orgId = actor.orgId;
    await this.uow.run(async ({ content, outbox }) => {
      // Snapshot before the delete — the event carries the last known state.
      const download = await content.getDownload(orgId, id);
      if (!download) {
        this.logger.warn('download delete rejected — not found', { orgId, downloadId: id });
        throw new NotFoundError('Download', id);
      }
      const linked = await content.spacesLinkingContent(orgId, id);
      const ok = await content.deleteDownload(orgId, id);
      if (!ok) {
        throw new NotFoundError('Download', id);
      }
      await outbox.append([
        contentEvents.downloadDeleted.make({ orgId, data: download }),
        ...(await this.spaceUpdates(content, orgId, linked, actor)),
      ]);
    });
    this.logger.info('download deleted', { orgId, downloadId: id, actorId: actor.id });
    await this.withdrawThumbnail(orgId, id);
  }

  // --- download asset links ------------------------------------------------

  async addDownloadAsset(
    downloadId: string,
    input: AddDownloadAssetInput,
    actor: Actor,
  ): Promise<void> {
    this.require(actor, 'downloads:write', downloadId);
    const orgId = actor.orgId;
    await this.assertAttachable(
      actor,
      downloadId,
      [input.assetId],
      () => this.downloadAssetIds(orgId, downloadId),
      'A download',
      { savedFor: 'download' },
    );
    await this.uow.run(async ({ content, outbox }) => {
      const assets = await content.addDownloadAsset(orgId, downloadId, input);
      await outbox.append([
        contentEvents.downloadAssetAdded.make({ orgId, data: { downloadId, assets } }),
      ]);
    });
    this.logger.info('download asset added', {
      orgId,
      downloadId,
      assetId: input.assetId,
      actorId: actor.id,
    });
  }

  async removeDownloadAsset(downloadId: string, assetId: string, actor: Actor): Promise<void> {
    this.require(actor, 'downloads:write', downloadId);
    const orgId = actor.orgId;
    await this.uow.run(async ({ content, outbox }) => {
      const assets = await content.removeDownloadAsset(orgId, downloadId, assetId);
      await outbox.append([
        contentEvents.downloadAssetRemoved.make({ orgId, data: { downloadId, assets } }),
      ]);
    });
    this.logger.info('download asset removed', { orgId, downloadId, assetId, actorId: actor.id });
  }

  async renameDownloadAsset(
    downloadId: string,
    assetId: string,
    displayName: string | null,
    actor: Actor,
  ): Promise<void> {
    this.require(actor, 'downloads:write', downloadId);
    const orgId = actor.orgId;
    await this.uow.run(async ({ content, outbox }) => {
      const assets = await content.renameDownloadAsset(orgId, downloadId, assetId, displayName);
      await outbox.append([
        contentEvents.downloadAssetRenamed.make({ orgId, data: { downloadId, assets } }),
      ]);
    });
    this.logger.info('download asset renamed', { orgId, downloadId, assetId, actorId: actor.id });
  }

  /** The caller must send the COMPLETE ordered set — a partial list would
   *  silently unlink whatever it omitted. */
  async reorderDownloadAssets(downloadId: string, assetIds: string[], actor: Actor): Promise<void> {
    this.require(actor, 'downloads:write', downloadId);
    const orgId = actor.orgId;
    await this.uow.run(async ({ content, outbox }) => {
      const current = await content.listDownloadAssets(orgId, downloadId);
      const currentIds = new Set(current.map((a) => a.assetId));
      const requestedIds = new Set(assetIds);
      if (
        requestedIds.size !== assetIds.length ||
        requestedIds.size !== currentIds.size ||
        !assetIds.every((id) => currentIds.has(id))
      ) {
        this.logger.warn('download asset reorder rejected — id set mismatch', {
          orgId,
          downloadId,
          assetIds,
          currentIds: [...currentIds],
        });
        throw new ConflictError("Ordered asset ids does not match the download's current assets");
      }
      const assets = await content.reorderDownloadAssets(orgId, downloadId, assetIds);
      await outbox.append([
        contentEvents.downloadAssetsReordered.make({ orgId, data: { downloadId, assets } }),
      ]);
    });
    this.logger.debug('download assets reordered', { orgId, downloadId });
  }

  lookupEvent(orgId: string, eventId: string): Promise<Event | null> {
    return this.repo.findEventById(orgId, eventId);
  }

  async createEvent(input: CreateEventInput, actor: Actor): Promise<string> {
    this.require(actor, 'events:write');
    assertEventTimes(input.startsAt, input.endsAt);
    const orgId = actor.orgId;
    const { settings, ...fields } = input;
    const event = await this.uow.run(async ({ content, outbox }) => {
      const created = await content.createEvent(orgId, fields);
      const event = settings
        ? { ...created, settings: await content.patchEventSettings(orgId, created.id, settings) }
        : created;
      await outbox.append([
        contentEvents.eventCreated.make({ orgId, data: event, metadata: actorMetadata(actor) }),
      ]);
      return event;
    });
    this.logger.info('event created', {
      orgId,
      eventId: event.id,
      title: event.title,
      actorId: actor.id,
    });
    return event.id;
  }

  async updateEvent(id: string, patch: UpdateEventInput, actor: Actor): Promise<void> {
    this.require(actor, 'events:write', id);
    const orgId = actor.orgId;
    await this.assertAttachable(
      actor,
      id,
      [patch.thumbnailAssetId],
      () => this.eventAssetIds(orgId, id),
      'An event',
      'image',
    );
    const { settings, ...fields } = patch;
    const { previous, event } = await this.uow.run(async ({ content, outbox }) => {
      const previous = await content.findEventById(orgId, id);
      if (!previous) {
        this.logger.warn('event update rejected — not found', { orgId, eventId: id });
        throw new NotFoundError('Event', id);
      }
      if (previous.status === 'canceled') {
        this.logger.warn('event update rejected — canceled', { orgId, eventId: id });
        throw new ConflictError('The event is canceled', 'canceled');
      }
      assertEventTimes(fields.startsAt ?? previous.startsAt, fields.endsAt ?? previous.endsAt);
      const updated = await content.updateEvent(orgId, id, fields);
      if (!updated) {
        throw new NotFoundError('Event', id);
      }
      const event: Event = settings
        ? { ...updated, settings: await content.patchEventSettings(orgId, id, settings) }
        : updated;
      await outbox.append([
        contentEvents.eventUpdated.make({
          orgId,
          data: event,
          metadata: eventChange(actor, previous, event),
        }),
      ]);
      return { previous, event };
    });
    this.logger.info('event updated', {
      orgId,
      eventId: id,
      fields: Object.keys(patch),
      actorId: actor.id,
    });
    await this.scheduleStartingSoon(orgId, previous, event);
    await this.syncThumbnail(event);
  }

  async cancelEvent(id: string, actor: Actor): Promise<void> {
    this.require(actor, 'events:write', id);
    const orgId = actor.orgId;
    const event = await this.uow.run(async ({ content, outbox }) => {
      const previous = await content.findEventById(orgId, id);
      if (!previous) {
        this.logger.warn('event cancel rejected — not found', { orgId, eventId: id });
        throw new NotFoundError('Event', id);
      }
      if (previous.status === 'canceled') {
        this.logger.warn('event cancel rejected — already canceled', { orgId, eventId: id });
        throw new ConflictError('The event is already canceled', 'canceled');
      }
      const updated = await content.updateEvent(orgId, id, { status: 'canceled' });
      if (!updated) {
        throw new NotFoundError('Event', id);
      }
      await outbox.append([
        contentEvents.eventUpdated.make({
          orgId,
          data: updated,
          metadata: eventChange(actor, previous, updated),
        }),
      ]);
      return updated;
    });
    this.logger.info('event canceled', { orgId, eventId: id, actorId: actor.id });
    await this.cancelStartingSoon(orgId, id);
    await this.syncThumbnail(event);
  }

  async deleteEvent(id: string, actor: Actor): Promise<void> {
    this.require(actor, 'events:delete', id);
    const orgId = actor.orgId;
    await this.uow.run(async ({ content, outbox }) => {
      const event = await content.findEventById(orgId, id);
      if (!event) {
        this.logger.warn('event delete rejected — not found', { orgId, eventId: id });
        throw new NotFoundError('Event', id);
      }
      const linked = await content.spacesLinkingContent(orgId, id);
      const ok = await content.deleteEvent(orgId, id);
      if (!ok) {
        throw new NotFoundError('Event', id);
      }
      await content.deleteEventSettings(orgId, id);
      await outbox.append([
        contentEvents.eventDeleted.make({ orgId, data: event, metadata: actorMetadata(actor) }),
        ...(await this.spaceUpdates(content, orgId, linked, actor)),
      ]);
    });
    this.logger.info('event deleted', { orgId, eventId: id, actorId: actor.id });
    await this.withdrawThumbnail(orgId, id);
    await this.cancelStartingSoon(orgId, id);
  }

  async startingSoon(orgId: string, eventId: string, lead: EventLead, now: Date): Promise<void> {
    const event = await this.repo.findEventById(orgId, eventId);
    if (!event || event.status !== 'published') {
      this.logger.debug('event no longer published', { orgId, eventId, lead });
      return;
    }
    const due = new Date(event.startsAt.getTime() - EVENT_LEADS[lead]);
    if (due > now) {
      await this.scheduler.at(EVENT_STARTING_SOON_JOB, due, startingSoonKey(eventId, lead), {
        orgId,
        eventId,
        lead,
      });
      this.logger.info('event starting soon timer moved', {
        orgId,
        eventId,
        lead,
        due: due.toISOString(),
      });
      return;
    }
    await this.uow.run(({ outbox }) =>
      outbox.append([
        contentEvents.eventStartingSoon.make({
          orgId,
          data: { eventId, lead, startsAt: event.startsAt },
        }),
      ]),
    );
    this.logger.info('event starting soon', { orgId, eventId, lead });
  }

  private async scheduleStartingSoon(orgId: string, previous: Event, event: Event): Promise<void> {
    if (event.status !== 'published') {
      if (previous.status === 'published') {
        await this.cancelStartingSoon(orgId, event.id);
      }
      return;
    }
    if (
      previous.status === 'published' &&
      previous.startsAt.getTime() === event.startsAt.getTime()
    ) {
      return;
    }
    const now = Date.now();
    for (const lead of EVENT_LEAD_KEYS) {
      const key = startingSoonKey(event.id, lead);
      const runAt = new Date(event.startsAt.getTime() - EVENT_LEADS[lead]);
      try {
        if (runAt.getTime() > now) {
          await this.scheduler.at(EVENT_STARTING_SOON_JOB, runAt, key, {
            orgId,
            eventId: event.id,
            lead,
          });
        } else {
          await this.scheduler.cancel(EVENT_STARTING_SOON_JOB, key);
        }
      } catch (err) {
        this.logger.error('event starting soon timer not set', {
          orgId,
          eventId: event.id,
          lead,
          err,
        });
      }
    }
  }

  private async cancelStartingSoon(orgId: string, eventId: string): Promise<void> {
    for (const lead of EVENT_LEAD_KEYS) {
      try {
        await this.scheduler.cancel(EVENT_STARTING_SOON_JOB, startingSoonKey(eventId, lead));
      } catch (err) {
        this.logger.warn('event starting soon timer not cancelled', { orgId, eventId, lead, err });
      }
    }
  }

  async addEventAsset(eventId: string, input: AddEventAssetInput, actor: Actor): Promise<void> {
    this.require(actor, 'events:write', eventId);
    const orgId = actor.orgId;
    await this.assertAttachable(
      actor,
      eventId,
      [input.assetId],
      () => this.eventAssetIds(orgId, eventId),
      'An event',
      { savedFor: 'event' },
    );
    await this.uow.run(async ({ content, outbox }) => {
      const assets = await content.addEventAsset(orgId, eventId, input);
      await outbox.append([
        contentEvents.eventAssetAdded.make({
          orgId,
          data: { eventId, assets },
          metadata: actorMetadata(actor),
        }),
      ]);
    });
    this.logger.info('event asset added', {
      orgId,
      eventId,
      assetId: input.assetId,
      actorId: actor.id,
    });
  }

  async removeEventAsset(eventId: string, assetId: string, actor: Actor): Promise<void> {
    this.require(actor, 'events:write', eventId);
    const orgId = actor.orgId;
    await this.uow.run(async ({ content, outbox }) => {
      const assets = await content.removeEventAsset(orgId, eventId, assetId);
      await outbox.append([
        contentEvents.eventAssetRemoved.make({
          orgId,
          data: { eventId, assets },
          metadata: actorMetadata(actor),
        }),
      ]);
    });
    this.logger.info('event asset removed', { orgId, eventId, assetId, actorId: actor.id });
  }

  async renameEventAsset(
    eventId: string,
    assetId: string,
    displayName: string | null,
    actor: Actor,
  ): Promise<void> {
    this.require(actor, 'events:write', eventId);
    const orgId = actor.orgId;
    await this.uow.run(async ({ content, outbox }) => {
      const assets = await content.renameEventAsset(orgId, eventId, assetId, displayName);
      await outbox.append([
        contentEvents.eventAssetRenamed.make({
          orgId,
          data: { eventId, assets },
          metadata: actorMetadata(actor),
        }),
      ]);
    });
    this.logger.info('event asset renamed', { orgId, eventId, assetId, actorId: actor.id });
  }

  async reorderEventAssets(eventId: string, assetIds: string[], actor: Actor): Promise<void> {
    this.require(actor, 'events:write', eventId);
    const orgId = actor.orgId;
    await this.uow.run(async ({ content, outbox }) => {
      const current = await content.listEventAssets(orgId, eventId);
      if (
        !sameIdSet(
          current.map((link) => link.assetId),
          assetIds,
        )
      ) {
        this.logger.warn('event asset reorder rejected — id set mismatch', {
          orgId,
          eventId,
          assetIds,
        });
        throw new ConflictError("Ordered asset ids does not match the event's current assets");
      }
      const assets = await content.reorderEventAssets(orgId, eventId, assetIds);
      await outbox.append([
        contentEvents.eventAssetsReordered.make({
          orgId,
          data: { eventId, assets },
          metadata: actorMetadata(actor),
        }),
      ]);
    });
    this.logger.debug('event assets reordered', { orgId, eventId });
  }

  // --- bundles --------------------------------------------------------------

  async createBundle(input: CreateBundleInput, actor: Actor): Promise<Bundle> {
    this.require(actor, 'bundles:write');
    const orgId = actor.orgId;
    const { bundle, items } = await this.uow.run(async ({ content, outbox }) => {
      // The repository writes the bundle and its initial items as one unit —
      // an unknown content id throws and nothing is created.
      const created = await content.createBundle(orgId, input);
      const initial = input.contentIds?.length
        ? await content.listBundleItems(orgId, created.id)
        : [];
      await outbox.append([
        contentEvents.bundleCreated.make({ orgId, data: created }),
        ...(initial.length > 0
          ? [
              contentEvents.bundleItemAdded.make({
                orgId,
                data: { bundleId: created.id, items: initial },
              }),
            ]
          : []),
      ]);
      return { bundle: created, items: initial };
    });
    this.logger.info('bundle created', {
      orgId,
      bundleId: bundle.id,
      name: bundle.name,
      itemCount: items.length,
      actorId: actor.id,
    });
    return bundle;
  }

  async updateBundle(id: string, patch: UpdateBundleInput, actor: Actor): Promise<Bundle> {
    this.require(actor, 'bundles:write');
    const orgId = actor.orgId;
    const bundle = await this.uow.run(async ({ content, outbox }) => {
      const updated = await content.updateBundle(orgId, id, patch);
      if (!updated) {
        this.logger.warn('bundle update rejected — not found', { orgId, bundleId: id });
        throw new NotFoundError('Bundle', id);
      }
      await outbox.append([contentEvents.bundleUpdated.make({ orgId, data: updated })]);
      return updated;
    });
    this.logger.info('bundle updated', {
      orgId,
      bundleId: id,
      fields: Object.keys(patch),
      actorId: actor.id,
    });
    return bundle;
  }

  async deleteBundle(id: string, actor: Actor): Promise<void> {
    this.require(actor, 'bundles:delete');
    const orgId = actor.orgId;
    await this.uow.run(async ({ content, outbox }) => {
      // Snapshot before the delete — the event carries the last known state.
      const bundle = await content.findBundleById(orgId, id);
      if (!bundle) {
        this.logger.warn('bundle delete rejected — not found', { orgId, bundleId: id });
        throw new NotFoundError('Bundle', id);
      }
      const ok = await content.deleteBundle(orgId, id);
      if (!ok) {
        throw new NotFoundError('Bundle', id);
      }
      await outbox.append([contentEvents.bundleDeleted.make({ orgId, data: bundle })]);
    });
    this.logger.info('bundle deleted', { orgId, bundleId: id, actorId: actor.id });
  }

  async addBundleItem(bundleId: string, contentId: string, actor: Actor): Promise<void> {
    this.require(actor, 'bundles:write');
    const orgId = actor.orgId;
    await this.uow.run(async ({ content, outbox }) => {
      const all = await content.addBundleItem(orgId, bundleId, contentId);
      await outbox.append([
        contentEvents.bundleItemAdded.make({ orgId, data: { bundleId, items: all } }),
      ]);
    });
    this.logger.info('bundle item added', { orgId, bundleId, contentId, actorId: actor.id });
  }

  async removeBundleItem(bundleId: string, contentId: string, actor: Actor): Promise<void> {
    this.require(actor, 'bundles:write');
    const orgId = actor.orgId;
    await this.uow.run(async ({ content, outbox }) => {
      const all = await content.removeBundleItem(orgId, bundleId, contentId);
      await outbox.append([
        contentEvents.bundleItemRemoved.make({ orgId, data: { bundleId, items: all } }),
      ]);
    });
    this.logger.info('bundle item removed', { orgId, bundleId, contentId, actorId: actor.id });
  }

  private async spaceUpdates(
    content: ContentRepository,
    orgId: string,
    spaceIds: string[],
    actor: Actor,
  ): Promise<NewDomainEvent[]> {
    const events: NewDomainEvent[] = [];
    for (const spaceId of spaceIds) {
      const space = await content.findSpace(orgId, spaceId);
      if (space) {
        events.push(
          contentEvents.spaceUpdated.make({ orgId, data: space, metadata: actorMetadata(actor) }),
        );
      }
    }
    return events;
  }

  private resolvedSpace(
    input: CreateSpaceInput | UpdateSpaceInput,
    current?: Space,
  ): {
    accessRule: Space['accessRule'];
    capacity: number | null;
    settings: SpaceSettings;
  } {
    const accessRule = input.accessRule ?? current?.accessRule ?? 'all_members';
    let capacity = input.capacity !== undefined ? input.capacity : (current?.capacity ?? null);
    if (accessRule === 'all_members') {
      if (input.capacity != null) {
        throw new InvalidInputError('An all-members space has no capacity');
      }
      capacity = null;
    }
    const settings = {
      ...(current?.settings ?? spaceSettingsDefaults),
      ...input.settings,
    };
    return { accessRule, capacity, settings };
  }

  communitiesWithDigest(): Promise<CommunityDigest[]> {
    return this.repo.communitiesWithDigest();
  }

  lookupSpace(orgId: string, spaceId: string): Promise<SpaceAggregate | null> {
    return this.repo.findSpace(orgId, spaceId);
  }

  lookupSpaces(orgId: string, communityId: string): Promise<SpaceAggregate[]> {
    return this.repo.listSpaces(orgId, communityId);
  }

  async getDmSettings(orgId: string, communityId: string): Promise<DmSettings | null> {
    const community = await this.repo.findCommunityById(orgId, communityId);
    return community?.settings.dm ?? null;
  }

  async createCommunity(input: CreateCommunityInput, actor: Actor): Promise<string> {
    this.require(actor, 'communities:write');
    const orgId = actor.orgId;
    const community = await this.uow.run(async ({ content, outbox }) => {
      const created = await content.createCommunity(orgId, input, slugify(input.title));
      await outbox.append([
        contentEvents.communityCreated.make({
          orgId,
          data: created,
          metadata: actorMetadata(actor),
        }),
      ]);
      return created;
    });
    this.logger.info('community created', {
      orgId,
      communityId: community.id,
      actorId: actor.id,
    });
    return community.id;
  }

  async updateCommunity(id: string, patch: UpdateCommunityInput, actor: Actor): Promise<void> {
    this.require(actor, 'communities:write', id);
    const orgId = actor.orgId;
    await this.assertAttachable(
      actor,
      id,
      [patch.thumbnailAssetId],
      async () => [(await this.repo.findCommunityById(orgId, id))?.thumbnailAssetId ?? null],
      'A community',
      'image',
    );
    const { settings, ...fields } = patch;
    const community = await this.uow.run(async ({ content, outbox }) => {
      const previous =
        fields.status === undefined ? null : await content.findCommunityById(orgId, id);
      const changed = await content.updateCommunity(orgId, id, fields);
      const updated =
        changed && settings ? await content.patchCommunitySettings(orgId, id, settings) : changed;
      if (!updated) {
        this.logger.warn('community update rejected — not found', {
          orgId,
          communityId: id,
          actorId: actor.id,
        });
        throw new NotFoundError('Community', id);
      }
      await outbox.append([
        contentEvents.communityUpdated.make({
          orgId,
          data: updated,
          metadata:
            fields.status === undefined
              ? actorMetadata(actor)
              : await this.statusChange(content, actor, id, previous?.status, updated.status),
        }),
      ]);
      return updated;
    });
    this.logger.info('community updated', {
      orgId,
      communityId: id,
      fields: Object.keys(patch),
      actorId: actor.id,
    });
    await this.syncThumbnail(community);
    if (patch.status !== undefined) {
      const spaces = await this.repo.listSpaces(orgId, id);
      await Promise.all(
        spaces.map((space) => this.syncSpaceImages(space, community.status === 'published')),
      );
    }
  }

  async deleteCommunity(id: string, actor: Actor): Promise<void> {
    this.require(actor, 'communities:delete', id);
    const orgId = actor.orgId;
    const spaceIds = await this.uow.run(async ({ content, outbox }) => {
      const community = await content.findCommunityById(orgId, id);
      if (!community) {
        this.logger.warn('community delete rejected — not found', {
          orgId,
          communityId: id,
          actorId: actor.id,
        });
        throw new NotFoundError('Community', id);
      }
      const linked = await content.spacesLinkingContent(orgId, id);
      const own = await content.listSpaces(orgId, id);
      const ok = await content.deleteCommunity(orgId, id);
      if (!ok) {
        throw new NotFoundError('Community', id);
      }
      await content.deleteCommunitySettings(orgId, id);
      await outbox.append([
        contentEvents.communityDeleted.make({
          orgId,
          data: community,
          metadata: actorMetadata(actor),
        }),
        ...(await this.spaceUpdates(content, orgId, linked, actor)),
      ]);
      return own.map((space) => space.id);
    });
    this.logger.info('community deleted', { orgId, communityId: id, actorId: actor.id });
    await this.withdrawThumbnail(orgId, id);
    await Promise.all(spaceIds.map((spaceId) => this.files.syncPublicImages(orgId, spaceId, [])));
  }

  async createSpace(communityId: string, input: CreateSpaceInput, actor: Actor): Promise<string> {
    this.require(actor, 'communities:write', communityId);
    const orgId = actor.orgId;
    const resolved = this.resolvedSpace(input);
    const space = await this.uow.run(async ({ content, outbox }) => {
      const community = await content.findCommunityById(orgId, communityId);
      if (!community) {
        this.logger.warn('space create rejected — community not found', {
          orgId,
          communityId,
          actorId: actor.id,
        });
        throw new NotFoundError('Community', communityId);
      }
      const created = await content.createSpace(orgId, communityId, {
        ...input,
        accessRule: resolved.accessRule,
        capacity: resolved.capacity,
        settings: resolved.settings,
      });
      await outbox.append([
        contentEvents.spaceCreated.make({
          orgId,
          data: created,
          metadata: actorMetadata(actor),
        }),
      ]);
      return created;
    });
    this.logger.info('space created', {
      orgId,
      communityId,
      spaceId: space.id,
      actorId: actor.id,
    });
    return space.id;
  }

  private async writableSpaceCommunity(spaceId: string, actor: Actor): Promise<string> {
    const space = await this.repo.findSpace(actor.orgId, spaceId);
    if (!space) {
      this.logger.warn('space not found', { orgId: actor.orgId, spaceId });
      throw new NotFoundError('Space', spaceId);
    }
    this.require(actor, 'communities:write', space.communityId);
    return space.communityId;
  }

  async updateSpace(spaceId: string, patch: UpdateSpaceInput, actor: Actor): Promise<void> {
    const communityId = await this.writableSpaceCommunity(spaceId, actor);
    const orgId = actor.orgId;
    await this.assertAttachable(
      actor,
      communityId,
      [patch.coverAssetId, patch.backgroundAssetId, patch.iconAssetId],
      async () => {
        const current = await this.repo.findSpace(orgId, spaceId);
        return current ? spaceImageIds(current) : [];
      },
      'A space',
      'image',
    );
    const space = await this.uow.run(async ({ content, outbox }) => {
      const current = await content.findSpace(orgId, spaceId);
      if (!current || current.communityId !== communityId) {
        this.logger.warn('space update rejected — not found', {
          orgId,
          communityId,
          spaceId,
          actorId: actor.id,
        });
        throw new NotFoundError('Space', spaceId);
      }
      const resolved = this.resolvedSpace(patch, current);
      const updated = await content.updateSpace(orgId, communityId, spaceId, {
        ...patch,
        accessRule: resolved.accessRule,
        capacity: resolved.capacity,
        settings: resolved.settings,
      });
      if (!updated) {
        throw new NotFoundError('Space', spaceId);
      }
      await outbox.append([
        contentEvents.spaceUpdated.make({
          orgId,
          data: updated,
          metadata: actorMetadata(actor),
        }),
      ]);
      return updated;
    });
    this.logger.info('space updated', { orgId, communityId, spaceId, actorId: actor.id });
    await this.syncSpaceImages(space, await this.communityPublished(orgId, communityId));
  }

  async deleteSpace(spaceId: string, actor: Actor): Promise<void> {
    const communityId = await this.writableSpaceCommunity(spaceId, actor);
    const orgId = actor.orgId;
    await this.uow.run(async ({ content, outbox }) => {
      const space = await content.findSpace(orgId, spaceId);
      if (!space || space.communityId !== communityId) {
        this.logger.warn('space delete rejected — not found', {
          orgId,
          communityId,
          spaceId,
          actorId: actor.id,
        });
        throw new NotFoundError('Space', spaceId);
      }
      const ok = await content.deleteSpace(orgId, communityId, spaceId);
      if (!ok) {
        throw new NotFoundError('Space', spaceId);
      }
      await outbox.append([
        contentEvents.spaceDeleted.make({
          orgId,
          data: space,
          metadata: actorMetadata(actor),
        }),
      ]);
    });
    this.logger.info('space deleted', { orgId, communityId, spaceId, actorId: actor.id });
    await this.files.syncPublicImages(orgId, spaceId, []);
  }

  async reorderSpaces(communityId: string, orderedIds: string[], actor: Actor): Promise<void> {
    this.require(actor, 'communities:write', communityId);
    const orgId = actor.orgId;
    await this.uow.run(async ({ content, outbox }) => {
      const community = await content.findCommunityById(orgId, communityId);
      if (!community) {
        this.logger.warn('spaces reorder rejected — community not found', {
          orgId,
          communityId,
          actorId: actor.id,
        });
        throw new NotFoundError('Community', communityId);
      }
      const current = await content.listSpaces(orgId, communityId);
      if (
        !sameIdSet(
          current.map((space) => space.id),
          orderedIds,
        )
      ) {
        throw new ConflictError("Ordered space ids do not match the community's spaces");
      }
      const reordered = await content.reorderSpaces(orgId, communityId, orderedIds);
      await outbox.append([
        contentEvents.spacesReordered.make({
          orgId,
          data: reordered,
          metadata: actorMetadata(actor),
        }),
      ]);
    });
    this.logger.info('spaces reordered', { orgId, communityId, actorId: actor.id });
  }

  async setSpaceTopics(spaceId: string, input: SetSpaceTopicsInput, actor: Actor): Promise<void> {
    const communityId = await this.writableSpaceCommunity(spaceId, actor);
    const orgId = actor.orgId;
    const names = input.topics.map((topic) => topic.name);
    if (new Set(names).size !== names.length) {
      throw new InvalidInputError('A space topic name is already used');
    }
    const notFound = (): NotFoundError => {
      this.logger.warn('space topics rejected — space not found', {
        orgId,
        communityId,
        spaceId,
        actorId: actor.id,
      });
      return new NotFoundError('Space', spaceId);
    };
    const current = await this.repo.findSpace(orgId, spaceId);
    if (!current || current.communityId !== communityId) {
      throw notFound();
    }
    const kept = new Set(input.topics.flatMap((topic) => (topic.id ? [topic.id] : [])));
    const removed = current.topics.filter((topic) => !kept.has(topic.id)).map((topic) => topic.id);
    if (
      removed.length > 0 &&
      (await this.postTopics().topicsInUse(orgId, spaceId, removed)).length > 0
    ) {
      throw new ConflictError(TOPIC_IN_USE);
    }
    await this.uow.run(async ({ content, outbox }) => {
      const locked = await content.lockSpace(orgId, spaceId);
      if (!locked || locked.communityId !== communityId) {
        throw notFound();
      }
      const updated = await content.setSpaceTopics(orgId, spaceId, input);
      await outbox.append([
        contentEvents.spaceUpdated.make({
          orgId,
          data: updated,
          metadata: actorMetadata(actor),
        }),
      ]);
    });
    this.logger.info('space topics set', { orgId, communityId, spaceId, actorId: actor.id });
  }

  async addSpaceLink(spaceId: string, contentId: string, actor: Actor): Promise<void> {
    const communityId = await this.writableSpaceCommunity(spaceId, actor);
    const orgId = actor.orgId;
    await this.uow.run(async ({ content, outbox }) => {
      const current = await content.findSpace(orgId, spaceId);
      if (!current || current.communityId !== communityId) {
        this.logger.warn('space link add rejected — space not found', {
          orgId,
          communityId,
          spaceId,
          actorId: actor.id,
        });
        throw new NotFoundError('Space', spaceId);
      }
      if (current.links.some((link) => link.contentId === contentId)) {
        throw new ConflictError('This space already links to that content');
      }
      const updated = await content.addSpaceLink(orgId, spaceId, contentId);
      await outbox.append([
        contentEvents.spaceUpdated.make({
          orgId,
          data: updated,
          metadata: actorMetadata(actor),
        }),
      ]);
    });
    this.logger.info('space link added', {
      orgId,
      communityId,
      spaceId,
      contentId,
      actorId: actor.id,
    });
  }

  async removeSpaceLink(spaceId: string, linkId: string, actor: Actor): Promise<void> {
    const communityId = await this.writableSpaceCommunity(spaceId, actor);
    const orgId = actor.orgId;
    await this.uow.run(async ({ content, outbox }) => {
      const current = await content.findSpace(orgId, spaceId);
      if (!current || current.communityId !== communityId) {
        this.logger.warn('space link remove rejected — space not found', {
          orgId,
          communityId,
          spaceId,
          actorId: actor.id,
        });
        throw new NotFoundError('Space', spaceId);
      }
      const updated = await content.removeSpaceLink(orgId, spaceId, linkId);
      await outbox.append([
        contentEvents.spaceUpdated.make({
          orgId,
          data: updated,
          metadata: actorMetadata(actor),
        }),
      ]);
    });
    this.logger.info('space link removed', {
      orgId,
      communityId,
      spaceId,
      linkId,
      actorId: actor.id,
    });
  }

  async reorderSpaceLinks(spaceId: string, orderedIds: string[], actor: Actor): Promise<void> {
    const communityId = await this.writableSpaceCommunity(spaceId, actor);
    const orgId = actor.orgId;
    await this.uow.run(async ({ content, outbox }) => {
      const current = await content.findSpace(orgId, spaceId);
      if (!current || current.communityId !== communityId) {
        this.logger.warn('space links reorder rejected — space not found', {
          orgId,
          communityId,
          spaceId,
          actorId: actor.id,
        });
        throw new NotFoundError('Space', spaceId);
      }
      if (
        !sameIdSet(
          current.links.map((link) => link.id),
          orderedIds,
        )
      ) {
        throw new ConflictError("Ordered link ids do not match the space's links");
      }
      const updated = await content.reorderSpaceLinks(orgId, spaceId, orderedIds);
      await outbox.append([
        contentEvents.spaceUpdated.make({
          orgId,
          data: updated,
          metadata: actorMetadata(actor),
        }),
      ]);
    });
    this.logger.info('space links reordered', {
      orgId,
      communityId,
      spaceId,
      actorId: actor.id,
    });
  }
}
