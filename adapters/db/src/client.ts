// Drizzle client + connection. Owns connection pooling (Drizzle does not).
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import type { Logger } from "@headless-lms/core/shared/ports";
import { describeError, noopLogger } from "@headless-lms/core/shared/logger";
import { openTransaction } from "./open-transaction.js";

/** Transaction executor — the same query surface as the root db.
 *  (Promoted from the structure.ts repository's local alias.) */
export type Tx = Parameters<Parameters<NodePgDatabase["transaction"]>[0]>[0];

/** What a Drizzle repository executes against: the root db OR a transaction
 *  handle — tx-bound repo instances are how DrizzleUnitOfWork guarantees no
 *  statement escapes the transaction. */
export type DbExecutor = NodePgDatabase | Tx;

// Centralized schema — re-exported so the db adapter is the single source for tables.
export * as schema from "./schema/index.js";

export type Db = ReturnType<typeof createDb>;

export interface DatabasePoolOptions {
  max?: number;
  idleTimeoutMillis?: number;
  connectionTimeoutMillis?: number;
  jit?: boolean;
}

export function createDb(
  connectionString: string,
  logger: Logger = noopLogger,
  poolOptions: DatabasePoolOptions = {},
) {
  const { jit = false, ...options } = poolOptions;
  const pool = new pg.Pool({
    connectionString,
    ...options,
    ...(!jit && {
      onConnect: async (client: pg.ClientBase) => {
        await client.query("set jit = off");
      },
    }),
  });
  pool.on("error", (error) => {
    logger.warn("database connection lost", { error: describeError(error) });
  });
  return joinOpenTransaction(drizzle(pool));
}

function joinOpenTransaction<D extends NodePgDatabase>(db: D): D {
  return new Proxy(db, {
    get(target, prop, receiver) {
      const source = (prop !== "$client" && openTransaction(receiver)) || target;
      const value: unknown = Reflect.get(source, prop);
      return typeof value === "function" ? value.bind(source) : value;
    },
  });
}
