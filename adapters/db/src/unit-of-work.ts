import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { UnitOfWork } from "@headless-lms/core/shared/ports";
import type { Tx } from "./client.js";
import { transactions, type OpenTransaction } from "./open-transaction.js";
import { translateDbError } from "./sql/pg-errors.js";

export class DrizzleUnitOfWork<Scope> implements UnitOfWork<Scope> {
  constructor(
    private readonly db: NodePgDatabase,
    private readonly makeScope: (tx: Tx) => Scope,
  ) {}

  async run<T>(fn: (scope: Scope) => Promise<T>): Promise<T> {
    const current = transactions.getStore();
    if (current?.open && current.db === this.db) {
      return this.join(current, fn);
    }
    try {
      return await this.db.transaction(async (tx) => {
        const opened: OpenTransaction = { db: this.db, tx, open: true };
        try {
          const result = await transactions.run(opened, () => fn(this.makeScope(tx)));
          if (opened.failure) {
            throw opened.failure.error;
          }
          return result;
        } finally {
          opened.open = false;
        }
      });
    } catch (err) {
      throw translateDbError(err);
    }
  }

  private async join<T>(current: OpenTransaction, fn: (scope: Scope) => Promise<T>): Promise<T> {
    try {
      return await fn(this.makeScope(current.tx));
    } catch (err) {
      const error = translateDbError(err);
      current.failure ??= { error };
      throw error;
    }
  }
}
