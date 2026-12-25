import { and, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { ORGANIZATION_SETTINGS_NAMESPACE } from "@headless-lms/core/organizations";
import type { Setting } from "@headless-lms/core/schemas";
import { settings } from "../../schema/settings.js";
import { deepMerge } from "../deep-merge.js";

function settingsKey(orgId: string, scopeId: string) {
  return and(
    eq(settings.orgId, orgId),
    eq(settings.namespace, ORGANIZATION_SETTINGS_NAMESPACE),
    eq(settings.scopeId, scopeId),
  );
}

export async function findSettings(
  db: NodePgDatabase,
  orgId: string,
  scopeId: string,
): Promise<Record<string, unknown> | null> {
  const [row] = await db
    .select({ value: settings.value })
    .from(settings)
    .where(settingsKey(orgId, scopeId))
    .limit(1);
  return row?.value ?? null;
}

export async function patchSettings(
  db: NodePgDatabase,
  orgId: string,
  scopeId: string,
  patch: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const key = settingsKey(orgId, scopeId);
  return db.transaction(async (tx) => {
    let [existing] = await tx.select().from(settings).where(key).for("update");
    if (!existing) {
      const [inserted] = await tx
        .insert(settings)
        .values({ orgId, namespace: ORGANIZATION_SETTINGS_NAMESPACE, scopeId, value: patch as Setting["value"] })
        .onConflictDoNothing()
        .returning();
      if (inserted) {
        return inserted.value;
      }
      [existing] = await tx.select().from(settings).where(key).for("update");
      if (!existing) {
        throw new Error("settings patch: row vanished mid-transaction");
      }
    }
    const [updated] = await tx
      .update(settings)
      .set({ value: deepMerge(existing.value, patch) as Setting["value"], updatedAt: new Date() })
      .where(key)
      .returning();
    if (!updated) {
      throw new Error("settings patch returned no row");
    }
    return updated.value;
  });
}
