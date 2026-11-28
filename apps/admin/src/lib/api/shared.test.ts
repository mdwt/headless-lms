import { describe, expect, it } from "vitest";

import { oneOf, SORTS, sortOf, toQuery } from "./shared";

describe("sortOf", () => {
  it("sends the primary sort when it is one of the list's keys", () => {
    const params = { page: 1, pageSize: 20, sort: [{ id: "lastActivityAt", desc: true }] };
    expect(sortOf(params, SORTS.students)).toBe("-lastActivityAt");
    expect(sortOf({ ...params, sort: [{ id: "name", desc: false }] }, SORTS.students)).toBe("name");
  });

  it("sends no sort for a column the list cannot sort by", () => {
    const params = { page: 1, pageSize: 20, sort: [{ id: "lastActiveAt", desc: true }] };
    expect(sortOf(params, SORTS.students)).toBeUndefined();
    expect(sortOf({ page: 1, pageSize: 20 }, SORTS.students)).toBeUndefined();
  });
});

describe("toQuery", () => {
  it("maps table params onto the list query", () => {
    expect(
      toQuery(
        {
          page: 2,
          pageSize: 10,
          search: "emma",
          sort: [{ id: "items", desc: false }],
          filters: { status: ["active", "invited"] },
        },
        ["status"],
        SORTS.team,
      ),
    ).toEqual({
      page: 2,
      pageSize: 10,
      search: "emma",
      sort: undefined,
      status: ["active", "invited"],
    });
  });
});

describe("oneOf", () => {
  it("sends a two-way filter only when one side is picked", () => {
    const params = { page: 1, pageSize: 20, filters: { enabled: ["true"] } };
    expect(oneOf(params, "enabled")).toBe("true");
    expect(
      oneOf({ ...params, filters: { enabled: ["true", "false"] } }, "enabled"),
    ).toBeUndefined();
    expect(oneOf({ page: 1, pageSize: 20 }, "enabled")).toBeUndefined();
  });
});
