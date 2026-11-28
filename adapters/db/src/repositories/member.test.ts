import { describe, it, expect } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import { DrizzleMemberRepository } from "./member.js";

function capture() {
  const statements: { text: string; params: unknown[] }[] = [];
  const client = {
    async query(config: string | { text: string }, params: unknown[] = []) {
      statements.push({ text: typeof config === "string" ? config : config.text, params });
      return { rows: [], rowCount: 0 };
    },
  };
  return { repo: new DrizzleMemberRepository(drizzle({ client: client as never })), statements };
}

describe("DrizzleMemberRepository.spaceMemberCounts", () => {
  it("counts the community's holders from content_access once and groups seated holders per space", async () => {
    const { repo, statements } = capture();
    await repo.spaceMemberCounts("org1", "cmy_1", ["ou_mod"]);
    const [statement] = statements;
    expect(statements).toHaveLength(1);
    expect(statement?.text).toMatch(
      /^with "holders" as \(select distinct "org_user_id" from "content_access"/,
    );
    expect(statement?.text).toContain("pc.status = 'published'");
    expect(statement?.text).toMatch(
      /"seated" as \(select "space_members"\."space_id", cast\(count\(\*\) as int\) as "count" from "space_members" inner join "holders"/,
    );
    expect(statement?.text).toContain('"space_members"."status" = $');
    expect(statement?.text).toMatch(/group by "space_members"\."space_id"\)/);
    expect(statement?.text).toMatch(
      /case when "spaces"\."access_rule" = 'all_members' then \(select cast\(count\(\*\) as int\) from "holders"\) else coalesce\("seated"\."count", 0\) end/,
    );
    expect(statement?.text).toMatch(/from "spaces" left join "seated"/);
    expect(statement?.text).not.toContain('from "org_users"');
    expect(statement?.text).toMatch(/not "space_members"\."org_user_id" in \(\$\d+\)/);
    expect(statement?.params).toContain("ou_mod");
  });
});
