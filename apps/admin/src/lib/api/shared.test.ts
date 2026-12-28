import { describe, expect, it } from "vitest";

import { entitlementsQuery, knownValues, reinstatedExpiry, toQuery } from "./shared";

const NOW = Date.parse("2026-12-01T00:00:00.000Z");
const IN_14_DAYS = "2026-12-15T00:00:00.000Z";

describe("entitlementsQuery", () => {
  it("asks for active grants expiring within 14 days when the expiry facet is soon", () => {
    expect(
      entitlementsQuery({ page: 1, pageSize: 10, filters: { expiresAt: ["soon"] } }, NOW),
    ).toMatchObject({ status: ["active"], expiresBefore: IN_14_DAYS });
  });

  it("keeps a status the table asked for next to the expiry facet", () => {
    expect(
      entitlementsQuery(
        { page: 1, pageSize: 10, filters: { expiresAt: ["soon"], status: ["revoked"] } },
        NOW,
      ),
    ).toMatchObject({ status: ["revoked"], expiresBefore: IN_14_DAYS });
  });

  it("sends neither without the expiry facet", () => {
    expect(
      entitlementsQuery({ page: 2, pageSize: 10, filters: { source: ["manual"] } }, NOW),
    ).toEqual(
      expect.objectContaining({
        page: 2,
        pageSize: 10,
        source: ["manual"],
        status: undefined,
        expiresBefore: undefined,
      }),
    );
  });
});

describe("reinstatedExpiry", () => {
  it("keeps an expiry that is still ahead", () => {
    expect(reinstatedExpiry(IN_14_DAYS, NOW)).toBe(IN_14_DAYS);
  });

  it("drops an expiry that has passed, which the API would refuse", () => {
    expect(reinstatedExpiry("2026-11-30T00:00:00.000Z", NOW)).toBeNull();
    expect(reinstatedExpiry("2026-12-01T00:00:00.000Z", NOW)).toBeNull();
  });

  it("keeps a grant without an expiry as it is", () => {
    expect(reinstatedExpiry(null, NOW)).toBeNull();
  });
});

describe("toQuery", () => {
  it("sends every selected value of a facet", () => {
    expect(
      toQuery(
        {
          page: 1,
          pageSize: 20,
          filters: { status: ["draft", "published"], category: ["Craft", "Selling"] },
        },
        ["status", "category"],
      ),
    ).toMatchObject({ status: ["draft", "published"], category: ["Craft", "Selling"] });
  });

  it("leaves out a facet with nothing selected", () => {
    expect(toQuery({ page: 1, pageSize: 20 }, ["status"]).status).toBeUndefined();
  });
});

describe("knownValues", () => {
  const WHEN = ["upcoming", "past"] as const;

  it("keeps every selected value the API knows, in order", () => {
    expect(
      knownValues(
        { page: 1, pageSize: 20, filters: { startsAt: ["upcoming", "later", "past"] } },
        "startsAt",
        WHEN,
      ),
    ).toEqual(["upcoming", "past"]);
  });

  it("is undefined when no known value is selected", () => {
    expect(
      knownValues({ page: 1, pageSize: 20, filters: { startsAt: ["later"] } }, "startsAt", WHEN),
    ).toBeUndefined();
  });
});
