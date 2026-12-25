import { describe, expect, it } from "vitest";

import { withMentionNames } from "./mentions";

describe("withMentionNames", () => {
  it("shows each mention token as the name of the person it mentions", () => {
    expect(
      withMentionNames("Thanks <@orm_emma> and <@orm_james>, see <@orm_emma>", [
        { orgUserId: "orm_emma", name: "Emma Adams" },
        { orgUserId: "orm_james", name: "James Park" },
      ]),
    ).toBe("Thanks @Emma Adams and @James Park, see @Emma Adams");
  });

  it("shows a person who is no longer in the organization as a deleted user", () => {
    expect(withMentionNames("What do you think <@orm_gone>?", [])).toBe(
      "What do you think @Deleted user?",
    );
  });

  it("leaves text without mentions as it is", () => {
    expect(withMentionNames("No one <@ here", [])).toBe("No one <@ here");
  });
});
