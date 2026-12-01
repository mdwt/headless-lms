import { describe, expect, it } from "vitest";

import { entitlementsQuery } from "./shared";

const NOW = Date.parse("2026-12-01T00:00:00.000Z");
const IN_14_DAYS = "2026-12-15T00:00:00.000Z";

describe("entitlementsQuery", () => {
  it("asks for active grants expiring within 14 days when the expiry facet is soon", () => {
    expect(
      entitlementsQuery({ page: 1, pageSize: 10, filters: { expiresAt: ["soon"] } }, NOW),
    ).toMatchObject({ status: "active", expiresBefore: IN_14_DAYS });
  });

  it("keeps a status the table asked for next to the expiry facet", () => {
    expect(
      entitlementsQuery(
        { page: 1, pageSize: 10, filters: { expiresAt: ["soon"], status: ["revoked"] } },
        NOW,
      ),
    ).toMatchObject({ status: "revoked", expiresBefore: IN_14_DAYS });
  });

  it("sends neither without the expiry facet", () => {
    expect(
      entitlementsQuery({ page: 2, pageSize: 10, filters: { source: ["manual"] } }, NOW),
    ).toEqual(
      expect.objectContaining({
        page: 2,
        pageSize: 10,
        source: "manual",
        status: undefined,
        expiresBefore: undefined,
      }),
    );
  });
});
