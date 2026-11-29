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
  it("opens any person's analytics whatever their roles", async () => {
    const { repo, statements } = capture();
    await repo.studentAnalytics("org1", "ou_1");
    for (const statement of statements) {
      expect(statement.text).not.toMatch(/role/);
      expect(statement.text).not.toMatch(IDENTITY_TABLES);
    }
  });
});

describe("DrizzleAdminRepository course learners", () => {
  it("reads the page of learners, with the people, their grants and progress, in one statement", async () => {
    const { repo, statements } = capture();
    await repo.courseLearners("org1", "crs_1", { page: 1, pageSize: 20, search: "ada" });
    expect(statements).toHaveLength(1);
    const { text, params } = statements[0]!;
    expect(text).toMatch(/^\s*with learner_grant as \(/);
    expect(text).toMatch(/from \(select count\(\*\)::int as total from listed\) counted/);
    for (const table of [
      "entitlements",
      "org_users",
      "users",
      "user_profiles",
      "ba_user",
      "invites",
      "progress_records",
    ]) {
      expect(text).toMatch(new RegExp(`\\b"?${table}"?\\b`));
    }
    expect(params).toContain("%ada%");
  });
});
