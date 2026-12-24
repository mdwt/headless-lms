// progress — Drizzle repository (implements the core outbound port).
import { and, eq, inArray, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type {
  ProgressMedia,
  ProgressRecord,
  ProgressRepository,
  ProgressTarget,
  ProgressTargetType,
} from "@headless-lms/core/progress";
import { progressRecords } from "../schema/progress.js";
import type { Logger } from "@headless-lms/core/shared/ports";
import { noopLogger } from "@headless-lms/core/shared/logger";
import { translateDbErrors } from "../sql/pg-errors.js";

const RECORD_COLUMNS = {
  id: progressRecords.id,
  orgId: progressRecords.orgId,
  orgUserId: progressRecords.orgUserId,
  targetType: progressRecords.targetType,
  targetId: progressRecords.targetId,
  startedAt: progressRecords.startedAt,
  position: progressRecords.position,
  completedAt: progressRecords.completedAt,
  createdAt: progressRecords.createdAt,
  updatedAt: progressRecords.updatedAt,
};

type Row = Pick<typeof progressRecords.$inferSelect, keyof typeof RECORD_COLUMNS>;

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
        updatedAt: new Date(record.updatedAt),
      })
      .onConflictDoNothing()
      .returning(RECORD_COLUMNS);
    return row ? toRecord(row) : null;
  }

  async findById(
    orgId: string,
    id: string,
    opts?: { forUpdate?: boolean },
  ): Promise<ProgressRecord | null> {
    const base = this.db
      .select(RECORD_COLUMNS)
      .from(progressRecords)
      .where(and(eq(progressRecords.orgId, orgId), eq(progressRecords.id, id)));
    const [row] = opts?.forUpdate ? await base.for("update") : await base;
    return row ? toRecord(row) : null;
  }

  async findByTarget(orgId: string, target: ProgressTarget): Promise<ProgressRecord | null> {
    const [row] = await this.db
      .select(RECORD_COLUMNS)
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
      .select(RECORD_COLUMNS)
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
    patch: Partial<Pick<ProgressRecord, "position" | "completedAt">>,
  ): Promise<ProgressRecord | null> {
    const [row] = await this.db
      .update(progressRecords)
      .set({
        ...("position" in patch ? { position: patch.position ?? null } : {}),
        ...("completedAt" in patch
          ? { completedAt: patch.completedAt ? new Date(patch.completedAt) : null }
          : {}),
      })
      .where(and(eq(progressRecords.orgId, orgId), eq(progressRecords.id, id)))
      .returning(RECORD_COLUMNS);
    return row ? toRecord(row) : null;
  }

  async readMedia(orgId: string, id: string): Promise<ProgressMedia> {
    const [row] = await this.db
      .select({ media: progressRecords.media })
      .from(progressRecords)
      .where(and(eq(progressRecords.orgId, orgId), eq(progressRecords.id, id)));
    return row?.media ?? {};
  }

  async saveMedia(orgId: string, id: string, media: ProgressMedia): Promise<void> {
    await this.db
      .update(progressRecords)
      .set({ media, updatedAt: sql`${progressRecords.updatedAt}` })
      .where(and(eq(progressRecords.orgId, orgId), eq(progressRecords.id, id)));
  }
}
translateDbErrors(DrizzleProgressRepository);
