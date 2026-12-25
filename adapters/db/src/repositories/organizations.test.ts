import { describe, it, expect } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import { DrizzleOrganizationsRepository } from "./organizations.js";

function repoWith() {
  const client = {
    async query() {
      return { rows: [], rowCount: 0 };
    },
  };
  const db = drizzle({ client: client as never });
  return new DrizzleOrganizationsRepository(db);
}

describe("DrizzleOrganizationsRepository", () => {
  it("returns null when no org user matched", async () => {
    expect(await repoWith().deleteOrgUser("org1", "orm_1")).toBeNull();
  });
});
