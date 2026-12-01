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

describe("DrizzleAdminRepository course learners", () => {
  function captureCourse() {
    const statements: { text: string; params: unknown[] }[] = [];
    const client = {
      async query(config: string | { text: string }, params: unknown[] = []) {
        const text = typeof config === "string" ? config : config.text;
        statements.push({ text, params });
        if (text.includes('from "courses"')) {
          return { rows: [{ id: "crs_1" }], rowCount: 1 };
        }
        if (text.includes("limit")) {
          return { rows: [], rowCount: 0 };
        }
        return { rows: [{ total: 0 }], rowCount: 1 };
      },
    };
    return {
      repo: new DrizzleAdminRepository(drizzle({ client: client as never })),
      statements,
    };
  }

  it("answers null for a course that does not exist", async () => {
    const { repo } = capture();
    await expect(repo.courseLearners("org1", "crs_x", { page: 1, pageSize: 20 })).resolves.toBe(
      null,
    );
  });

  it("lists one row per learner from any grant opening the course, bundles and inactive grants included", async () => {
    const { repo, statements } = captureCourse();
    await repo.courseLearners("org1", "crs_1", {
      page: 1,
      pageSize: 20,
      search: "sar",
      people: ["ou_1"],
    });
    const list = statements.find((s) => s.text.includes("limit"));
    expect(list?.text).toMatch(
      /with "learner_grant" as \(select distinct on \("entitlements"\."org_user_id"\)/,
    );
    expect(list?.text).toMatch(
      /"entitlements"\."bundle_id" = any \(array\(\s*select bi\.bundle_id from bundle_items bi/,
    );
    expect(list?.text).toMatch(/end as "grant_status"/);
    expect(list?.text).not.toMatch(/as "status"/);
    expect(list?.text).not.toMatch(/"entitlements"\."status" = 'active'/);
    expect(list?.text).not.toMatch(/content_access/);
    expect(list?.text).toMatch(/inner join unnest\(\$\d+::text\[\]\) with ordinality as named/);
    for (const statement of statements) {
      expect(statement.text).not.toMatch(IDENTITY_TABLES);
    }
    expect(list?.params).toContain("crs_1");
  });
});
