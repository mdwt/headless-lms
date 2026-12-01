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

describe("DrizzleMemberRepository.directory paging", () => {
  it("pages and counts the directory in the order of the given org user ids, reading no identity table", async () => {
    const { repo, statements } = capture();
    await expect(
      repo.directory("org1", "cmy_1", { page: 3, pageSize: 10, people: ["ou_2", "ou_1"] }, []),
    ).resolves.toEqual({ rows: [], total: 0, page: 3, pageSize: 10 });
    expect(statements).toHaveLength(2);
    expect(statements[0]?.text).toMatch(
      /inner join unnest\(\$\d+::text\[\]\) with ordinality as named\(org_user_id, position\)/,
    );
    expect(statements[0]?.text).toMatch(/order by named\.position limit \$\d+ offset \$\d+$/);
    expect(statements[0]?.params).toEqual(expect.arrayContaining([["ou_2", "ou_1"], 10, 20]));
    expect(statements[1]?.text).toMatch(/^select cast\(count\(\*\) as int\) from "org_users"/);
    for (const statement of statements) {
      expect(statement.text).not.toMatch(/"users"|user_profiles|"ba_user"/);
    }
  });
});
