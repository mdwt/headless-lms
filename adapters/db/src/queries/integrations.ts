import { sql } from "drizzle-orm";
import type { IntegrationsQueries } from "@headless-lms/core/integrations";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type { ConnectionDetail, ConnectionListItem } from "@headless-lms/core/types";
import type { QueryDb } from "./db.js";
import { toDate } from "../sql/values.js";
import { translateDbErrors } from "../repositories/pg-errors.js";

type ConnectionRecord = {
  org_id: string;
  id: string;
  integration_id: string;
  config: ConnectionListItem["config"];
  active: boolean;
  created_at: Date | string;
  updated_at: Date | string;
};

export class DrizzleIntegrationsQueries implements IntegrationsQueries {
  constructor(private readonly db: QueryDb) {}

  listConnections(scope: QueryScope): Promise<ConnectionListItem[]> {
    return this.readConnections(scope.orgId);
  }

  async getConnection(id: string, scope: QueryScope): Promise<ConnectionDetail> {
    const [connection] = await this.readConnections(scope.orgId, id);
    if (!connection) {
      throw new NotFoundError("Connection", id);
    }
    return connection;
  }

  private async readConnections(orgId: string, id?: string): Promise<ConnectionListItem[]> {
    const result = await this.db.execute<ConnectionRecord>(sql`
      select c.org_id, c.id, c.integration_id, c.config, c.active, c.created_at, c.updated_at
      from connections c
      where c.org_id = ${orgId}
        ${id === undefined ? sql`` : sql`and c.id = ${id}`}
      order by c.integration_id, c.id
    `);
    return result.rows.map((row) => ({
      orgId: row.org_id,
      id: row.id,
      integrationId: row.integration_id,
      config: row.config,
      active: row.active,
      createdAt: toDate(row.created_at),
      updatedAt: toDate(row.updated_at),
    }));
  }
}

translateDbErrors(DrizzleIntegrationsQueries);
