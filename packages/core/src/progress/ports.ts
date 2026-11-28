// progress context — ports.
// Inbound: the use-case interface the service implements.
// Outbound: the persistence contract the repository fulfils.
import type { OutboxAppender, UnitOfWork } from '../shared/ports.js';
import type { Actor } from '../shared/actor.js';
import type { CourseManagementService } from '../content/index.js';
import type { ProgressRecord } from './model.js';
import type { ProgressTarget, ReportProgressInput } from './types.js';

// Inbound port (use cases the service exposes).
export interface ProgressService {
  /** Process a usage report: ensure the record, apply position, evaluate
   *  completion (activity rule, then module/course against current structure),
   *  emit events. Returns the activity's record after the decision. The actor
   *  reports on themselves. */
  report(input: ReportProgressInput, actor: Actor): Promise<ProgressRecord>;
  /** Fetch the record for a single (student, target), or null. */
  get(orgId: string, target: ProgressTarget): Promise<ProgressRecord | null>;
  /** Records for a set of target ids — the read the reporting layer composes. */
  listByTargets(orgId: string, orgUserId: string, targetIds: string[]): Promise<ProgressRecord[]>;
  recountCourse(orgId: string, courseId: string, completersOf?: string): Promise<void>;
}

// Outbound port (persistence contract the repository fulfils).
export interface ProgressRepository {
  /** Conflict-safe insert. null = lost a concurrent-insert race (unique key already taken). */
  insert(orgId: string, record: ProgressRecord): Promise<ProgressRecord | null>;
  /** Scoped to the org — returns the record for the unique (student, target) key, or null. */
  findByTarget(orgId: string, target: ProgressTarget): Promise<ProgressRecord | null>;
  /** All of the student's records whose targetId is in the set. `forUpdate` takes tx-scoped
   *  row locks (ordered) to serialize concurrent reports for the same student+course. */
  findByTargets(
    orgId: string,
    orgUserId: string,
    targetIds: string[],
    opts?: { forUpdate?: boolean },
  ): Promise<ProgressRecord[]>;
  update(
    orgId: string,
    id: string,
    patch: Partial<
      Pick<ProgressRecord, 'position' | 'completedAt' | 'completedActivities' | 'lastActivityAt'>
    >,
  ): Promise<ProgressRecord | null>;
  lockCourse(orgId: string, courseId: string, mode: 'shared' | 'exclusive'): Promise<void>;
  recountCompletedActivities(
    orgId: string,
    courseId: string,
    activityIds: string[],
    completersOf?: string,
  ): Promise<number>;
}

/** Access is resolved by entitlements — a report is only taken from a student
 *  who can open the course. */
export interface ContentAccessReader {
  hasAccess(orgId: string, orgUserId: string, contentId: string): Promise<boolean>;
}

export type CourseReader = Pick<
  CourseManagementService,
  'getActivity' | 'findCourse' | 'listCourseModules' | 'listCourseActivities'
>;

export interface SystemActors {
  systemActor(orgId: string): Actor;
}

/** Writes that emit events run through this scope so row + outbox entry commit
 *  in one transaction. */
export interface ProgressWriteScope {
  progress: ProgressRepository;
  outbox: OutboxAppender;
}
export type ProgressUnitOfWork = UnitOfWork<ProgressWriteScope>;
