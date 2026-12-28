import { describe, expect, it } from "vitest";

import { parseListParams } from "./parse-list-params";

const defaults = { pageSize: 20 };

describe("parseListParams", () => {
  it("reads the page and page size", () => {
    const params = parseListParams({ page: "3", pageSize: "50" }, defaults);
    expect(params.page).toBe(3);
    expect(params.pageSize).toBe(50);
  });

  it("falls back to the first page and the default size", () => {
    expect(parseListParams({ page: "0", pageSize: "x" }, defaults)).toMatchObject({
      page: 1,
      pageSize: 20,
    });
    expect(parseListParams({}, defaults)).toMatchObject({ page: 1, pageSize: 20 });
  });

  it.each(["9007199254740992", "99999999999999999999"])(
    "keeps an oversized page %s within the API limit",
    (page) => {
      expect(parseListParams({ page }, defaults).page).toBe(Number.MAX_SAFE_INTEGER);
      expect(parseListParams(new URLSearchParams({ page }), defaults).page).toBe(
        Number.MAX_SAFE_INTEGER,
      );
    },
  );

  it("keeps the page size within the API limit", () => {
    expect(parseListParams({ pageSize: "100" }, defaults).pageSize).toBe(100);
    expect(parseListParams({ pageSize: "101" }, defaults).pageSize).toBe(100);
    expect(parseListParams({ pageSize: "99999999999999999999" }, defaults).pageSize).toBe(100);
  });
});
