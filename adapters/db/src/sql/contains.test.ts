import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { contains, containsPattern } from "./contains.js";

describe("contains", () => {
  it("escapes the backslash, '%' and '_' so they match themselves", () => {
    expect(containsPattern("50%_off\\now")).toBe("%50\\%\\_off\\\\now%");
    expect(containsPattern("plain")).toBe("%plain%");
  });

  it("matches case-insensitively with backslash as the escape character", () => {
    const query = new PgDialect().sqlToQuery(contains(sql`title`, "a_b"));
    expect(query.sql).toBe("title ilike $1 escape '\\'");
    expect(query.params).toEqual(["%a\\_b%"]);
  });
});
