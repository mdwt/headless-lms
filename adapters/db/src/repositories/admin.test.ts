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

describe("DrizzleAdminRepository entitlement overview", () => {
  it("reads the page of grants, with each holder and what each grant opens, in one statement", async () => {
    const { repo, statements } = capture();
    const scope = { org: false, content: ["evn_1"] };
    await repo.entitlements("org1", {
      page: 2,
      pageSize: 20,
      search: "ada",
      type: "event",
      sort: "title",
      readable: { course: scope, download: scope, community: scope, event: scope, bundle: false },
    });
    expect(statements).toHaveLength(1);
    const { text, params } = statements[0]!;
    expect(text).toMatch(/from \(select count\(\*\)::int as total from listed\) counted/);
    for (const table of [
      "entitlements",
      "content_items",
      "courses",
      "downloads",
      "communities",
      "events",
      "bundles",
      "org_users",
      "users",
      "user_profiles",
      "ba_user",
      "invites",
    ]) {
      expect(text).toMatch(new RegExp(`\\b"?${table}"?\\b`));
    }
    expect(text).toMatch(/limit \$\d+ offset \$\d+/);
    expect(params).toContain("%ada%");
    expect(params).toContainEqual(["evn_1"]);
  });
});
