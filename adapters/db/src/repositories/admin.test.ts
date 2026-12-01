import { describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import { DrizzleAdminRepository } from "./admin.js";

function capture() {
  const statements: { text: string; params: unknown[] }[] = [];
  const client = {
    async query(config: string | { text: string }, params: unknown[] = []) {
      const text = typeof config === "string" ? config : config.text;
      statements.push({ text, params });
      if (text.startsWith('select "org_users"."id" from')) {
        return { rows: [["ou_1"]], rowCount: 1 };
      }
      return { rows: text.startsWith("select count(*)") ? [{ total: 0 }] : [], rowCount: 0 };
    },
  };
  return {
    repo: new DrizzleAdminRepository(drizzle({ client: client as never })),
    statements,
  };
}

const IDENTITY_TABLES = /"users"|\busers\b|user_profiles|"ba_user"/;

describe("DrizzleAdminRepository student analytics", () => {
  it("opens any person's analytics whatever their roles, reading no identity table", async () => {
    const { repo, statements } = capture();
    await repo.studentAnalytics("org1", "ou_1");
    for (const statement of statements) {
      expect(statement.text).not.toMatch(/role/);
      expect(statement.text).not.toMatch(IDENTITY_TABLES);
    }
  });
});
