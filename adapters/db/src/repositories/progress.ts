// progress — Drizzle repository (implements the core outbound port).
import { and, eq, inArray, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type {
  ProgressRecord,
  ProgressRepository,
  ProgressTarget,
  ProgressTargetType,
} from "@headless-lms/core/progress";
import { progressRecords } from "../schema/progress.js";
import type { Logger } from "@headless-lms/core/shared/ports";
import { noopLogger } from "@headless-lms/core/shared/logger";
import { translateDbErrors } from "./pg-errors.js";

type Row = typeof progressRecords.$inferSelect;

function toRecord(row: Row): ProgressRecord {
  return {
    id: row.id,
    orgId: row.orgId,
    orgUserId: row.orgUserId,
    targetType: row.targetType as ProgressTargetType,
    targetId: row.targetId,
    startedAt: row.startedAt,
    position: row.position ?? null,
    completedAt: row.completedAt,
    completedActivities: row.completedActivities,
    lastActivityAt: row.lastActivityAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class DrizzleProgressRepository implements ProgressRepository {
  constructor(
    private readonly db: NodePgDatabase,
    private readonly logger: Logger = noopLogger,
  ) {}

  async insert(orgId: string, record: ProgressRecord): Promise<ProgressRecord | null> {
    const [row] = await this.db
      .insert(progressRecords)
      .values({
        id: record.id,
        orgId,
        orgUserId: record.orgUserId,
        targetType: record.targetType,
        targetId: record.targetId,
        startedAt: new Date(record.startedAt),
        position: record.position ?? null,
        completedAt: record.completedAt ? new Date(record.completedAt) : null,
        completedActivities: record.completedActivities,
        lastActivityAt: record.lastActivityAt ? new Date(record.lastActivityAt) : null,
        updatedAt: new Date(record.updatedAt),
      })
      .onConflictDoNothing()
      .returning();
    return row ? toRecord(row) : null;
  }

  async findByTarget(orgId: string, target: ProgressTarget): Promise<ProgressRecord | null> {
    const [row] = await this.db
      .select()
      .from(progressRecords)
      .where(
        and(
          eq(progressRecords.orgId, orgId),
          eq(progressRecords.orgUserId, target.orgUserId),
          eq(progressRecords.targetType, target.targetType),
          eq(progressRecords.targetId, target.targetId),
        ),
      )
      .limit(1);
    return row ? toRecord(row) : null;
  }

  async findByTargets(
    orgId: string,
    orgUserId: string,
    targetIds: string[],
    opts?: { forUpdate?: boolean },
  ): Promise<ProgressRecord[]> {
    if (targetIds.length === 0) {
      return [];
    }
    const base = this.db
      .select()
      .from(progressRecords)
      .where(
        and(
          eq(progressRecords.orgId, orgId),
          eq(progressRecords.orgUserId, orgUserId),
          inArray(progressRecords.targetId, targetIds),
        ),
      );
    // Deterministic lock order prevents deadlock between overlapping reports.
    const rows = opts?.forUpdate
      ? await base.orderBy(progressRecords.id).for("update")
      : await base;
    return rows.map(toRecord);
  }

  async update(
    orgId: string,
    id: string,
    patch: Partial<
      Pick<ProgressRecord, "position" | "completedAt" | "completedActivities" | "lastActivityAt">
    >,
  ): Promise<ProgressRecord | null> {
    const [row] = await this.db
      .update(progressRecords)
      .set({
        ...("position" in patch ? { position: patch.position ?? null } : {}),
        ...("completedAt" in patch
          ? { completedAt: patch.completedAt ? new Date(patch.completedAt) : null }
          : {}),
        ...("completedActivities" in patch
          ? { completedActivities: patch.completedActivities ?? null }
          : {}),
        ...("lastActivityAt" in patch
          ? { lastActivityAt: patch.lastActivityAt ? new Date(patch.lastActivityAt) : null }
          : {}),
      })
      .where(and(eq(progressRecords.orgId, orgId), eq(progressRecords.id, id)))
      .returning();
    return row ? toRecord(row) : null;
  }

  async lockCourse(orgId: string, courseId: string, mode: "shared" | "exclusive"): Promise<void> {
    const key = sql`hashtextextended(${orgId} || '/' || ${courseId}, 0)`;
    await this.db.execute(
      mode === "shared"
        ? sql`select pg_advisory_xact_lock_shared(${key})`
        : sql`select pg_advisory_xact_lock(${key})`,
    );
  }

  async recountCompletedActivities(
    orgId: string,
    courseId: string,
    activityIds: string[],
    completersOf?: string,
  ): Promise<number> {
    const completers = completersOf
      ? sql`and exists (
          select 1 from progress_records x
          where x.org_id = cr.org_id
            and x.org_user_id = cr.org_user_id
            and x.target_type = 'activity'
            and x.target_id = ${completersOf}
            and x.completed_at is not null
        )`
      : sql``;
    const result = await this.db.execute(sql`
      with counted as materialized (
        select cr.id, cr.completed_activities as stored, (
          select count(*) from progress_records pr
          where pr.org_id = cr.org_id
            and pr.org_user_id = cr.org_user_id
            and pr.target_type = 'activity'
            and pr.completed_at is not null
            and pr.target_id = any(${sql.param(activityIds)}::text[])
        )::int as done
        from progress_records cr
        where cr.org_id = ${orgId}
          and cr.target_type = 'course'
          and cr.target_id = ${courseId}
          ${completers}
      )
      update progress_records course_record
      set completed_activities = counted.done
      from counted
      where course_record.org_id = ${orgId}
        and course_record.id = counted.id
        and counted.stored is distinct from counted.done
    `);
    return result.rowCount ?? 0;
  }
}
translateDbErrors(DrizzleProgressRepository);
