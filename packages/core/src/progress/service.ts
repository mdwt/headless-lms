// progress context — service implementation (inbound port).
// The frontend only reports usage; this service makes every completion
// decision. One report batch runs in one UoW transaction: ensure the record,
// merge item payloads into the per-subject state map, evaluate the activity's
// completion rule, then module/course against current published structure —
// appending events with the writes. The container is resolved from the
// hierarchy (activity → module → course), never supplied by the caller.
// Percentage/resume are derived by readers, never stored here.
import { genId } from '../shared/id.js';
import { NotFoundError } from '../shared/errors.js';
import type { ProgressRecord } from './model.js';
import type {
  ContentAccessReader,
  CourseReader,
  ProgressRepository,
  ProgressService,
  ProgressUnitOfWork,
  ProgressWriteScope,
  SystemActors,
} from './ports.js';
import type { ProgressReportItem, ProgressTarget, ReportProgressInput } from './types.js';
import { progressEvents, type NewProgressEvent } from './events.js';
import type { Activity, Module } from '../content/index.js';
import type { Actor } from '../shared/actor.js';
import type { JsonValue } from '../types/index.js';
import type { Logger } from '../shared/ports.js';
import { noopLogger } from '../shared/logger.js';

/** Mirrors reporting/member: `settings.published === false` is the only draft signal. */
export function isActivityPublished(settings: unknown): boolean {
  return (settings as { published?: boolean } | null)?.published !== false;
}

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
function completionSatisfied(settings: unknown, claimed: boolean): boolean {
  const rule = (settings as { completion?: { rule?: string } } | null)?.completion?.rule;
  if (!rule || rule === 'manual') {
    return claimed;
  }
  return false;
}

type Reporter = ReportProgressInput & { orgUserId: string };

export type ProgressServiceParams = {
  repo: ProgressRepository;
  content: CourseReader;
  access: ContentAccessReader;
  system: SystemActors;
  uow: ProgressUnitOfWork;
  logger?: Logger;
};

export class ProgressServiceImpl implements ProgressService {
  private readonly repo: ProgressRepository;
  private readonly content: CourseReader;
  private readonly access: ContentAccessReader;
  private readonly system: SystemActors;
  private readonly uow: ProgressUnitOfWork;
  private readonly logger: Logger;

  constructor(params: ProgressServiceParams) {
    this.repo = params.repo;
    this.content = params.content;
    this.access = params.access;
    this.system = params.system;
    this.uow = params.uow;
    this.logger = params.logger ?? noopLogger;
  }

  async report(report: ReportProgressInput, actor: Actor): Promise<ProgressRecord> {
    const orgId = actor.orgId;
    const input: Reporter = { ...report, orgUserId: actor.id };
    const system = this.system.systemActor(orgId);
    const activity = await this.content.getActivity(input.activityId, system);
    if (!activity || !isActivityPublished(activity.settings)) {
      throw new NotFoundError('Activity', input.activityId);
    }
    const courseId = activity.courseId;
    const course = await this.content.findCourse(courseId, system);
    const opens =
      course !== null &&
      (actor.permissions.has('courses:read', courseId) ||
        (course.status === 'published' &&
          (await this.access.hasAccess(orgId, actor.id, courseId))));
    if (!opens) {
      this.logger.warn('progress report refused — course not open', {
        orgId,
        activityId: input.activityId,
        actorId: actor.id,
      });
      throw new NotFoundError('Activity', input.activityId);
    }
    return this.uow.run(async (scope) => {
      await scope.progress.lockCourse(orgId, courseId, 'shared');
      const [modules, courseActivities] = await Promise.all([
        this.content.listCourseModules(courseId, system),
        this.content.listCourseActivities(courseId, system),
      ]);
      const publishedIds = courseActivities
        .filter((a) => isActivityPublished(a.settings))
        .map((a) => a.id);
      // Serializes concurrent reports for this student+course (locks are tx-scoped;
      // both racers lock in the same order, the loser waits and then sees committed state).
      const lockIds = [...publishedIds, ...modules.map((m) => m.id), courseId];
      const locked = await scope.progress.findByTargets(orgId, input.orgUserId, lockIds, {
        forUpdate: true,
      });
      const events: NewProgressEvent[] = [];
      const held = locked.find((r) => r.targetType === 'course' && r.targetId === courseId);
      const courseRecord =
        held ?? (await this.openCourseRecord(orgId, input.orgUserId, courseId, scope));
      const ensured = await this.ensureActivityRecord(orgId, input, scope, events);
      let record = ensured.record;
      let touched = ensured.created;
      const state = mergeReports(record.position, input.reports);
      if (state.changed) {
        record = (await scope.progress.update(orgId, record.id, { position: state.map })) ?? record;
        touched = true;
      }
      const completes =
        !record.completedAt && completionSatisfied(activity.settings, state.claimed);
      if (completes) {
        record =
          (await scope.progress.update(orgId, record.id, {
            completedAt: new Date(),
          })) ?? record;
        events.push(progressEvents.progressCompleted.make({ orgId, data: record }));
        touched = true;
      }
      const recount = completes || !held || held.completedActivities === null;
      if (touched || recount) {
        const done = recount ? await this.completedIn(orgId, input, publishedIds, scope) : null;
        await scope.progress.update(orgId, courseRecord.id, {
          lastActivityAt: new Date(),
          ...(done ? { completedActivities: done.size } : {}),
        });
        if (completes && done) {
          await this.completeContainers(
            orgId,
            input,
            courseId,
            modules,
            courseActivities,
            done,
            scope,
            events,
          );
          this.logger.info('progress completed', { orgId, recordId: record.id });
        }
      }
      if (events.length > 0) {
        await scope.outbox.append(events);
      }
      return record;
    });
  }

  private async completedIn(
    orgId: string,
    input: Reporter,
    activityIds: string[],
    scope: ProgressWriteScope,
  ): Promise<Set<string>> {
    const records = await scope.progress.findByTargets(orgId, input.orgUserId, activityIds);
    return new Set(
      records.filter((r) => r.targetType === 'activity' && r.completedAt).map((r) => r.targetId),
    );
  }

  private async openCourseRecord(
    orgId: string,
    orgUserId: string,
    courseId: string,
    scope: ProgressWriteScope,
  ): Promise<ProgressRecord> {
    const now = new Date();
    const inserted = await scope.progress.insert(orgId, {
      id: genId('progress'),
      orgId,
      orgUserId,
      targetType: 'course',
      targetId: courseId,
      startedAt: now,
      position: null,
      completedAt: null,
      completedActivities: 0,
      lastActivityAt: now,
      createdAt: now,
      updatedAt: now,
    });
    if (inserted) {
      return inserted;
    }
    const [winner] = (
      await scope.progress.findByTargets(orgId, orgUserId, [courseId], { forUpdate: true })
    ).filter((r) => r.targetType === 'course');
    if (!winner) {
      throw new Error('course progress record vanished after insert conflict');
    }
    return winner;
  }

  private async ensureActivityRecord(
    orgId: string,
    input: Reporter,
    scope: ProgressWriteScope,
    events: NewProgressEvent[],
  ): Promise<{ record: ProgressRecord; created: boolean }> {
    const target: ProgressTarget = {
      orgUserId: input.orgUserId,
      targetType: 'activity',
      targetId: input.activityId,
    };
    const existing = await scope.progress.findByTarget(orgId, target);
    if (existing) {
      return { record: existing, created: false };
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
      completedActivities: null,
      lastActivityAt: null,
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
      return { record: winner, created: false };
    }
    events.push(progressEvents.progressStarted.make({ orgId, data: record }));
    this.logger.info('progress started', { orgId, recordId: record.id });
    return { record, created: true };
  }

  /** After an activity completes: newly-complete containers get their records
   *  (created complete) and a progress.completed event — same transaction. */
  private async completeContainers(
    orgId: string,
    input: Reporter,
    courseId: string,
    modules: Module[],
    courseActivities: Activity[],
    done: Set<string>,
    scope: ProgressWriteScope,
    events: NewProgressEvent[],
  ): Promise<void> {
    const published = courseActivities.filter((a) => isActivityPublished(a.settings));
    const byModule = modules.map((m) => ({
      id: m.id,
      activityIds: published.filter((a) => a.moduleId === m.id).map((a) => a.id),
    }));
    const allIds = byModule.flatMap((m) => m.activityIds);
    const containing = byModule.find((m) => m.activityIds.includes(input.activityId));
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
        completedActivities: null,
        lastActivityAt: null,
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

  get(orgId: string, target: ProgressTarget): Promise<ProgressRecord | null> {
    return this.repo.findByTarget(orgId, target);
  }

  listByTargets(orgId: string, orgUserId: string, targetIds: string[]): Promise<ProgressRecord[]> {
    return this.repo.findByTargets(orgId, orgUserId, targetIds);
  }

  async recountCourse(orgId: string, courseId: string, completersOf?: string): Promise<void> {
    const system = this.system.systemActor(orgId);
    const course = await this.content.findCourse(courseId, system);
    if (!course) {
      return;
    }
    const recounted = await this.uow.run(async (scope) => {
      await scope.progress.lockCourse(orgId, courseId, 'exclusive');
      const activities = await this.content.listCourseActivities(courseId, system);
      const publishedIds = activities
        .filter((a) => isActivityPublished(a.settings))
        .map((a) => a.id);
      return scope.progress.recountCompletedActivities(orgId, courseId, publishedIds, completersOf);
    });
    if (recounted > 0) {
      this.logger.info('course progress recounted', { orgId, courseId, recounted });
    }
  }
}
