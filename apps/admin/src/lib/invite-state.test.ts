import { describe, expect, it } from "vitest";

import { inviteState } from "./invite-state";

describe("inviteState", () => {
  it("is active for an active person, with or without a pending role-change invite", () => {
    expect(inviteState({ status: "active", invitedAt: null })).toBe("active");
    expect(inviteState({ status: "active", invitedAt: "2026-11-01T09:00:00.000Z" })).toBe(
      "active",
    );
  });

  it("is invited while an invited person's invite is pending", () => {
    expect(inviteState({ status: "invited", invitedAt: "2026-11-01T09:00:00.000Z" })).toBe(
      "invited",
    );
  });

  it("is not invited once the invite of a person kept for a role or a grant is cancelled", () => {
    expect(inviteState({ status: "invited", invitedAt: null })).toBe("not_invited");
  });
});
