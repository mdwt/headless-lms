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

describe("DrizzleAdminRepository students", () => {
  it("reads no identity table and applies a name search as the given org user ids, in their order", async () => {
    const { repo, statements } = capture();
    await repo.listStudents("org1", {
      page: 1,
      pageSize: 20,
      search: "ada",
      people: ["ou_2", "ou_1"],
    });
    for (const statement of statements) {
      expect(statement.text).not.toMatch(IDENTITY_TABLES);
      expect(statement.text).not.toMatch(/ilike/);
    }
    const page = statements.find((s) => s.text.includes("limit"));
    expect(page?.text).toMatch(
      /inner join unnest\(\$\d+::text\[\]\) with ordinality as named\(org_user_id, position\) on named\.org_user_id = "org_users"\."id"/,
    );
    expect(page?.text).toMatch(/order by named\.position/);
    expect(page?.params).toContainEqual(["ou_2", "ou_1"]);
  });

  it("lists as students the org users without an org role, leaving out who was invited to the team", async () => {
    const { repo, statements } = capture();
    await repo.listStudents("org1", { page: 1, pageSize: 20, invitedTeam: ["ou_9"] });
    const list = statements.find((s) => s.text.includes("limit"));
    expect(list?.text).not.toMatch(/"org_users"\."role"/);
    expect(list?.text).toMatch(
      /not exists \(\s*select 1 from "role_assignments" ra[^]*ra\.content_id is null/,
    );
    expect(list?.text).toMatch(/not \(org_users\.id = any\(\$\d+::text\[\]\)\)/);
    expect(list?.params).toContainEqual(["ou_9"]);
  });

  it("opens any person's record and analytics whatever their roles", async () => {
    const { repo, statements } = capture();
    await repo.getStudent("org1", "ou_1");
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
