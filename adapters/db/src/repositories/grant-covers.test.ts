import { describe, it, expect } from "vitest";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { grantExpired, grantIsActive } from "./grant-covers.js";

const dialect = new PgDialect();

function render(fragment: ReturnType<typeof sql>): string {
  return dialect.sqlToQuery(fragment).sql;
}

describe("expiry predicate", () => {
  it("expires a grant at expires_at and keeps it active strictly before", () => {
    expect(render(grantExpired(sql`x`))).toBe("(x is not null and x <= now())");
    expect(render(grantIsActive({ status: sql`s`, expiresAt: sql`x` }))).toBe(
      "(s = 'active' and not (x is not null and x <= now()))",
    );
  });
});
