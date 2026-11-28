import { describe, it, expect, vi } from "vitest";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/node-postgres";
import { holdsCommunity } from "./reporting-access.js";
import { DrizzleAdminRepository } from "./admin.js";
import { DrizzleOrganizationsRepository } from "./organizations.js";

const dialect = new PgDialect();

function render(fragment: ReturnType<typeof sql>): string {
  return dialect.sqlToQuery(fragment).sql;
}

function capturingDb() {
  const queries: { text: string; values: unknown[] }[] = [];
  const query = vi.fn(async (q: string | { text: string; values?: unknown[] }, v?: unknown[]) => {
    queries.push({
      text: typeof q === "string" ? q : q.text,
      values: v ?? (typeof q === "string" ? [] : (q.values ?? [])),
    });
    return { rows: [], rowCount: 0, fields: [] };
  });
  return { db: drizzle({ client: { query } as never }), queries };
}

describe("access in reporting", () => {
  it("counts the admin overview from content_access, the single access definition", async () => {
    const { db, queries } = capturingDb();
    await new DrizzleAdminRepository(db).overview("org-1");
    const text = queries.map((q) => q.text).join("\n");
    expect(text).toContain('from "content_access"');
    expect(text).not.toMatch(/>= now\(\)|< now\(\)/);
  });
});

describe("community membership predicate", () => {
  it("requires a published community beside an active grant", () => {
    const text = render(holdsCommunity(sql`o`, sql`u`, sql`c`));
    expect(text).toContain("pc.status = 'published'");
    expect(text).toContain("ci.type = $1");
  });

  it("drives the directory in one statement: a holder of a role giving communities:read, or a grant to the published community", async () => {
    const { db, queries } = capturingDb();
    await new DrizzleOrganizationsRepository(db).directoryPage("org-1", "cmy_1", {
      page: 1,
      pageSize: 20,
      readers: { org: ["owner"], item: ["host"] },
    });
    expect(queries).toHaveLength(1);
    expect(queries[0]!.text).toContain("pc.status = 'published'");
    expect(queries[0]!.text).not.toContain('"org_users"."role"');
    expect(queries[0]!.values).toEqual(expect.arrayContaining([["owner"], ["host"]]));
  });
});
