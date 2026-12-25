// The frontend only reports usage; this service makes every completion
// decision. One report batch runs in one UoW transaction: ensure the record,
// merge item payloads into the per-subject state map, evaluate the activity's
// completion rule, then module/course against current published structure —
// appending events with the writes. The container is resolved from the
// hierarchy (activity → module → course), never supplied by the caller.
// Percentage/resume are derived by readers, never stored here.
import { genId } from '../shared/id.js';
import { NotFoundError } from '../shared/errors.js';
import type { ProgressMedia, ProgressRecord } from './model.js';
import type {
  ContentAccessReader,
  CourseReader,
  ProgressService,
  ProgressUnitOfWork,
  ProgressWriteScope,
  SystemActors,
} from './ports.js';
import type { ProgressReportItem, ProgressTarget, ReportProgressInput } from './types.js';
import { progressEvents, type NewProgressEvent } from './events.js';
import { VIDEO_FLUSH_JOB } from './jobs.js';
import type { ActivityCourseStructure } from '../content/index.js';
import type { Actor } from '../shared/actor.js';
import type { JsonValue } from '../types/index.js';
import { idSchema, type ProgressVideoEvent } from '../types/schemas/index.js';
import type { Logger, Scheduler } from '../shared/ports.js';
import { noopLogger } from '../shared/logger.js';

/** Fold a report batch into the record's per-subject state map. Reserved keys
 *  (`asset` = subject, `completed` = claim) are stripped; the rest is the asset
 *  type's own vocabulary, stored opaquely — latest report per subject wins. */
function mergeReports(
  position: unknown,
  items: ProgressReportItem[],
): { map: Record<string, JsonValue>; changed: boolean; claimed: boolean } {
  const map = { ...((position as Record<string, JsonValue> | null) ?? {}) };
  let changed = false;
  let claimed = false;
  for (const item of items) {
    const { asset, completed, ...payload } = item;
    if (completed === true) {
      claimed = true;
    }
    if (Object.keys(payload).length > 0) {
      map[asset ?? 'self'] = payload;
      changed = true;
    }
  }
  return { map, changed, claimed };
}

/** The completion-rule seam. Only `manual` ships: no authored rule → the
 *  learner's claim decides. Authored rules are never satisfied until their
 *  evaluators exist. Future rules evaluate against the accumulated state map. */
function completionSatisfied(completion: JsonValue | null, claimed: boolean): boolean {
  const rule = (completion as { rule?: string } | null)?.rule;
  if (!rule || rule === 'manual') {
    return claimed;
  }
  return false;
}

const FLUSH_DELAY_MS = 60_000;
const FINISHED_WITHIN_SECONDS = 2;
const LONGEST_VIDEO_SECONDS = 365 * 24 * 60 * 60;
const VIDEOS_PER_RECORD = 100;

interface VideoReport {
  assetId: string;
  seconds: number;
  furthest: number;
  watched: number;
  duration: number | null;
}

interface PlannedFlush {
  assetId: string;
  dueAt: Date;
}

function isSeconds(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && value <= LONGEST_VIDEO_SECONDS;
}

function isId(value: string | undefined): value is string {
  return value !== undefined && idSchema.safeParse(value).data === value;
}

function videoReport(assetId: string | undefined, state: unknown): VideoReport | null {
  if (!isId(assetId) || typeof state !== 'object' || state === null) {
    return null;
  }
  const { seconds, furthest, watched, duration } = state as Record<string, unknown>;
  if (!isSeconds(seconds) || !isSeconds(furthest) || !isSeconds(watched)) {
    return null;
  }
  if (typeof duration === 'number' && duration > LONGEST_VIDEO_SECONDS) {
    return null;
  }
  const known = isSeconds(duration) && duration > 0;
  return { assetId, seconds, furthest, watched, duration: known ? duration : null };
}

function ownEntry<T>(map: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(map, key) ? map[key] : undefined;
}

function storedWatched(position: ProgressRecord['position'], assetId: string): number {
  const state = ownEntry((position ?? {}) as Record<string, JsonValue>, assetId);
  const watched = (state as { watched?: unknown } | null | undefined)?.watched;
  return isSeconds(watched) ? watched : 0;
}

type VideoMedia = ProgressMedia[string];

function highestOf(entry: VideoMedia): number {
  return entry.highestWatched ?? entry.emittedWatched;
}

function isOwnDueTime(flushDueAt: string | null, dueAt: string | undefined): boolean {
  if (flushDueAt === null) {
    return false;
  }
  return dueAt === undefined ? new Date(flushDueAt).getTime() <= Date.now() : flushDueAt === dueAt;
}

function secondsToEmit(entry: VideoMedia): number {
  return Math.max(0, Math.round((highestOf(entry) - entry.emittedWatched) * 1000) / 1000);
}

function videoEvent(
  record: ProgressRecord,
  courseId: string,
  report: VideoReport,
  watchedSeconds: number,
  addedSeconds: number,
): { orgId: string; data: ProgressVideoEvent } {
  return {
    orgId: record.orgId,
    data: {
      orgId: record.orgId,
      orgUserId: record.orgUserId,
      activityId: record.targetId,
      courseId,
      assetId: report.assetId,
      seconds: report.seconds,
      furthest: report.furthest,
      watchedSeconds,
      addedSeconds,
      duration: report.duration,
    },
  };
}

type Reporter = ReportProgressInput & { orgUserId: string };

export type ProgressServiceParams = {
  content: CourseReader;
  access: ContentAccessReader;
  system: SystemActors;
  uow: ProgressUnitOfWork;
  scheduler: Pick<Scheduler, 'at'>;
  logger?: Logger;
};

export class ProgressServiceImpl implements ProgressService {
  private readonly content: CourseReader;
  private readonly access: ContentAccessReader;
  private readonly system: SystemActors;
  private readonly uow: ProgressUnitOfWork;
  private readonly scheduler: Pick<Scheduler, 'at'>;
  private readonly logger: Logger;

  constructor(params: ProgressServiceParams) {
    this.content = params.content;
    this.access = params.access;
    this.system = params.system;
    this.uow = params.uow;
    this.scheduler = params.scheduler;
    this.logger = params.logger ?? noopLogger;
  }

  async report(report: ReportProgressInput, actor: Actor): Promise<ProgressRecord> {
    const orgId = actor.orgId;
    const input: Reporter = { ...report, orgUserId: actor.id };
    const system = this.system.systemActor(orgId);
    const structure = await this.content.findActivityCourseStructure(input.activityId, system);
    if (!structure) {
      throw new NotFoundError('Activity', input.activityId);
    }
    const { courseId, modules } = structure;
    const opens =
      actor.permissions.has('courses:read', courseId) ||
      (structure.courseStatus === 'published' &&
        (await this.access.hasAccess(orgId, actor.id, courseId)));
    if (!opens) {
      this.logger.warn('progress report refused — course not open', {
        orgId,
        activityId: input.activityId,
        actorId: actor.id,
      });
      throw new NotFoundError('Activity', input.activityId);
    }
    const { saved, flushes } = await this.uow.run(async (scope) => {
      // Serializes concurrent reports for this student+course (locks are tx-scoped;
      // both racers lock in the same order, the loser waits and then sees committed state).
      const lockIds = [
        ...modules.flatMap((m) => m.activityIds),
        ...modules.map((m) => m.id),
        courseId,
      ];
      await scope.progress.findByTargets(orgId, input.orgUserId, lockIds, { forUpdate: true });
      const events: NewProgressEvent[] = [];
      let record = await this.ensureActivityRecord(orgId, input, scope, events);
      const before = record.position;
      const state = mergeReports(record.position, input.reports);
      if (state.changed) {
        record = (await scope.progress.update(orgId, record.id, { position: state.map })) ?? record;
      }
      const planned = await this.trackVideos(
        record,
        before,
        courseId,
        input.reports,
        scope,
        events,
      );
      if (!record.completedAt && completionSatisfied(structure.completion, state.claimed)) {
        record =
          (await scope.progress.update(orgId, record.id, {
            completedAt: new Date(),
          })) ?? record;
        events.push(progressEvents.progressCompleted.make({ orgId, data: record }));
        await this.completeContainers(orgId, input, courseId, modules, scope, events);
        this.logger.info('progress completed', { orgId, recordId: record.id });
      }
      if (events.length > 0) {
        await scope.outbox.append(events);
      }
      return { saved: record, flushes: planned };
    });
    await this.scheduleFlushes(saved, courseId, flushes);
    return saved;
  }

  async flushVideo(input: {
    orgId: string;
    recordId: string;
    assetId: string;
    courseId: string;
    dueAt?: string | undefined;
  }): Promise<void> {
    const { orgId, recordId, assetId, courseId, dueAt } = input;
    await this.uow.run(async (scope) => {
      const record = await scope.progress.findById(orgId, recordId, { forUpdate: true });
      if (!record) {
        return;
      }
      const media = await scope.progress.readMedia(orgId, recordId);
      const entry = ownEntry(media, assetId);
      if (!entry) {
        return;
      }
      const position = (record.position ?? {}) as Record<string, JsonValue>;
      const report = videoReport(assetId, ownEntry(position, assetId));
      const added = report ? secondsToEmit(entry) : 0;
      const highest = highestOf(entry);
      const clears = isOwnDueTime(entry.flushDueAt, dueAt);
      if (added === 0 && !clears) {
        return;
      }
      await scope.progress.saveMedia(orgId, recordId, {
        ...media,
        [assetId]: {
          ...entry,
          emittedWatched: entry.emittedWatched + added,
          flushDueAt: clears ? null : entry.flushDueAt,
        },
      });
      if (report && added > 0) {
        await scope.outbox.append([
          progressEvents.videoWatched.make(videoEvent(record, courseId, report, highest, added)),
        ]);
      }
    });
  }

  private async trackVideos(
    record: ProgressRecord,
    before: ProgressRecord['position'],
    courseId: string,
    items: ProgressReportItem[],
    scope: ProgressWriteScope,
    events: NewProgressEvent[],
  ): Promise<PlannedFlush[]> {
    const reports = items.flatMap((item) => videoReport(item.asset, item) ?? []);
    if (reports.length === 0) {
      return [];
    }
    const stored = await scope.progress.readMedia(record.orgId, record.id);
    let media = stored;
    const flushes: PlannedFlush[] = [];
    const now = Date.now();
    for (const report of reports) {
      const { assetId } = report;
      const known = ownEntry(media, assetId);
      if (!known && Object.keys(media).length >= VIDEOS_PER_RECORD) {
        continue;
      }
      let entry = known;
      if (!entry) {
        const emittedWatched = storedWatched(before, assetId);
        entry = {
          highestWatched: emittedWatched,
          emittedWatched,
          flushDueAt: null,
          finished: false,
        };
      }
      const highestWatched = Math.max(highestOf(entry), report.watched);
      if (!known) {
        events.push(
          progressEvents.videoStarted.make(videoEvent(record, courseId, report, highestWatched, 0)),
        );
      }
      if (highestWatched > highestOf(entry)) {
        entry = { ...entry, highestWatched };
      }
      const added = secondsToEmit(entry);
      const atEnd =
        report.duration !== null && report.furthest >= report.duration - FINISHED_WITHIN_SECONDS;
      if (atEnd && !entry.finished) {
        events.push(
          progressEvents.videoFinished.make(
            videoEvent(record, courseId, report, highestWatched, added),
          ),
        );
        entry = {
          ...entry,
          emittedWatched: entry.emittedWatched + added,
          finished: true,
        };
      } else if (
        added > 0 &&
        (entry.flushDueAt === null || new Date(entry.flushDueAt).getTime() < now)
      ) {
        const dueAt = new Date(now + FLUSH_DELAY_MS);
        flushes.push({ assetId, dueAt });
        entry = { ...entry, flushDueAt: dueAt.toISOString() };
      }
      if (entry !== known) {
        media = { ...media, [assetId]: entry };
      }
    }
    if (media !== stored) {
      await scope.progress.saveMedia(record.orgId, record.id, media);
    }
    return flushes;
  }

  private async scheduleFlushes(
    record: ProgressRecord,
    courseId: string,
    flushes: PlannedFlush[],
  ): Promise<void> {
    const { orgId, id: recordId } = record;
    for (const { assetId, dueAt } of flushes) {
      try {
        const key = `${recordId}:${assetId}:${dueAt.getTime()}`;
        await this.scheduler.at(VIDEO_FLUSH_JOB, dueAt, key, {
          orgId,
          recordId,
          assetId,
          courseId,
          dueAt: dueAt.toISOString(),
        });
      } catch (err) {
        this.logger.error('video flush not scheduled', { orgId, recordId, assetId, err });
      }
    }
  }

  private async ensureActivityRecord(
    orgId: string,
    input: Reporter,
    scope: ProgressWriteScope,
    events: NewProgressEvent[],
  ): Promise<ProgressRecord> {
    const target: ProgressTarget = {
      orgUserId: input.orgUserId,
      targetType: 'activity',
      targetId: input.activityId,
    };
    const existing = await scope.progress.findByTarget(orgId, target);
    if (existing) {
      return existing;
    }
    const now = new Date();
    const record = await scope.progress.insert(orgId, {
      id: genId('progress'),
      orgId,
      orgUserId: input.orgUserId,
      targetType: 'activity',
      targetId: input.activityId,
      startedAt: now,
      position: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    });
    if (!record) {
      // Lost a concurrent first-touch insert: the winner owns the row and emitted
      // progress.started. Return its row without re-emitting.
      const winner = await scope.progress.findByTarget(orgId, target);
      if (!winner) {
        throw new Error('progress record vanished after insert conflict');
      }
      return winner;
    }
    events.push(progressEvents.progressStarted.make({ orgId, data: record }));
    this.logger.info('progress started', { orgId, recordId: record.id });
    return record;
  }

  /** After an activity completes: newly-complete containers get their records
   *  (created complete) and a progress.completed event — same transaction. */
  private async completeContainers(
    orgId: string,
    input: Reporter,
    courseId: string,
    modules: ActivityCourseStructure['modules'],
    scope: ProgressWriteScope,
    events: NewProgressEvent[],
  ): Promise<void> {
    const allIds = modules.flatMap((m) => m.activityIds);
    const records = await scope.progress.findByTargets(orgId, input.orgUserId, allIds);
    const done = new Set(
      records.filter((r) => r.targetType === 'activity' && r.completedAt).map((r) => r.targetId),
    );
    const containing = modules.find((m) => m.activityIds.includes(input.activityId));
    if (containing && containing.activityIds.every((id) => done.has(id))) {
      await this.ensureContainerComplete(orgId, input, 'module', containing.id, scope, events);
    }
    if (allIds.length > 0 && allIds.every((id) => done.has(id))) {
      await this.ensureContainerComplete(orgId, input, 'course', courseId, scope, events);
    }
  }

  private async ensureContainerComplete(
    orgId: string,
    input: Reporter,
    targetType: 'module' | 'course',
    targetId: string,
    scope: ProgressWriteScope,
    events: NewProgressEvent[],
  ): Promise<void> {
    const target: ProgressTarget = { orgUserId: input.orgUserId, targetType, targetId };
    let existing = await scope.progress.findByTarget(orgId, target);
    if (existing?.completedAt) {
      return;
    }
    if (!existing) {
      const now = new Date();
      const inserted = await scope.progress.insert(orgId, {
        id: genId('progress'),
        orgId,
        orgUserId: input.orgUserId,
        targetType,
        targetId,
        startedAt: now,
        position: null,
        completedAt: now,
        createdAt: now,
        updatedAt: now,
      });
      if (inserted) {
        events.push(progressEvents.progressCompleted.make({ orgId, data: inserted }));
        return;
      }
      // Lost a concurrent insert: re-read the winner's row.
      existing = await scope.progress.findByTarget(orgId, target);
      if (existing?.completedAt) {
        return;
      }
      if (!existing) {
        throw new Error('progress container record vanished after insert conflict');
      }
    }
    const record =
      (await scope.progress.update(orgId, existing.id, {
        completedAt: new Date(),
      })) ?? existing;
    events.push(progressEvents.progressCompleted.make({ orgId, data: record }));
  }
}
