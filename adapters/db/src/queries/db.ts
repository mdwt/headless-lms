import type { NodePgDatabase } from "drizzle-orm/node-postgres";

type Reads = "select" | "selectDistinct" | "selectDistinctOn";

export type QueryDb = Pick<NodePgDatabase, Reads | "$with" | "execute"> & {
  with(
    ...queries: Parameters<NodePgDatabase["with"]>
  ): Pick<ReturnType<NodePgDatabase["with"]>, Reads>;
};
