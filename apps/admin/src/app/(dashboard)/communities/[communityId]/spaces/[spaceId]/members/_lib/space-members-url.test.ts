import { describe, expect, it } from "vitest";

import { spaceMembersHref, spaceMembersPageOf } from "./space-members-url";

const PATH = "/communities/cmy_1/spaces/spc_1/members";

describe("spaceMembersPageOf", () => {
  it("reads each list's page from its own key and falls back to the first page", () => {
    expect(spaceMembersPageOf({ members: "3", requests: "2" }, "active")).toBe(3);
    expect(spaceMembersPageOf({ members: "3", requests: "2" }, "requested")).toBe(2);
    expect(spaceMembersPageOf({ members: "x" }, "active")).toBe(1);
    expect(spaceMembersPageOf({}, "invited")).toBe(1);
  });
});

describe("spaceMembersHref", () => {
  it("moves one list's page and keeps the others", () => {
    const current = new URLSearchParams("requests=2&q=emma");
    expect(spaceMembersHref(PATH, current, { status: "active", page: 4 })).toBe(
      `${PATH}?requests=2&q=emma&members=4`,
    );
    expect(spaceMembersHref(PATH, current, { status: "requested", page: 1 })).toBe(
      `${PATH}?q=emma`,
    );
  });

  it("searches the members from their first page and clears an empty search", () => {
    const current = new URLSearchParams("members=5&requests=2&q=emma");
    expect(spaceMembersHref(PATH, current, { search: "oliver" })).toBe(
      `${PATH}?requests=2&q=oliver`,
    );
    expect(spaceMembersHref(PATH, current, { search: "" })).toBe(`${PATH}?requests=2`);
  });
});
