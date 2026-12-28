import { describe, expect, it } from "vitest";

import { rosterHref, rosterPageOf } from "./roster-url";

const PATH = "/communities/cmy_1/spaces/spc_1/members";

describe("rosterPageOf", () => {
  it("reads each list's page from its own key and falls back to the first page", () => {
    expect(rosterPageOf({ members: "3", requests: "2" }, "active")).toBe(3);
    expect(rosterPageOf({ members: "3", requests: "2" }, "requested")).toBe(2);
    expect(rosterPageOf({ members: "x" }, "active")).toBe(1);
    expect(rosterPageOf({}, "invited")).toBe(1);
  });

  it.each(["9007199254740992", "99999999999999999999", "1e300"])(
    "keeps an oversized page %s within the API limit",
    (page) => {
      expect(rosterPageOf({ members: page }, "active")).toBe(Number.MAX_SAFE_INTEGER);
    },
  );
});

describe("rosterHref", () => {
  it("moves one list's page and keeps the others", () => {
    const current = new URLSearchParams("requests=2&q=emma");
    expect(rosterHref(PATH, current, { status: "active", page: 4 })).toBe(
      `${PATH}?requests=2&q=emma&members=4`,
    );
    expect(rosterHref(PATH, current, { status: "requested", page: 1 })).toBe(`${PATH}?q=emma`);
  });

  it("searches the members from their first page and clears an empty search", () => {
    const current = new URLSearchParams("members=5&requests=2&q=emma");
    expect(rosterHref(PATH, current, { search: "oliver" })).toBe(`${PATH}?requests=2&q=oliver`);
    expect(rosterHref(PATH, current, { search: "" })).toBe(`${PATH}?requests=2`);
  });
});
