import { describe, expect, it } from "vitest";

import { personLines, withMentionNames } from "./format";

describe("personLines", () => {
  it("shows a named person's name with the address under it", () => {
    expect(
      personLines({ firstName: "Emma", lastName: "Adams", email: "emma@example.com" }),
    ).toEqual({
      name: "Emma Adams",
      email: "emma@example.com",
    });
  });

  it("shows a person without a name by their address alone", () => {
    expect(personLines({ firstName: null, lastName: null, email: "new@example.com" })).toEqual({
      name: "new@example.com",
      email: null,
    });
  });

  it("falls back to the given label when neither name nor address is shown", () => {
    expect(personLines({ firstName: null, lastName: null, email: null }, "Student")).toEqual({
      name: "Student",
      email: null,
    });
  });
});

describe("withMentionNames", () => {
  it("shows each mention token as the name of the person it mentions", () => {
    expect(
      withMentionNames("Thanks <@ou_emma> and <@ou_james>, see <@ou_emma>", [
        { orgUserId: "ou_emma", name: "Emma Adams" },
        { orgUserId: "ou_james", name: "James Park" },
      ]),
    ).toBe("Thanks @Emma Adams and @James Park, see @Emma Adams");
  });

  it("shows a person no longer in the organization as a deleted user", () => {
    expect(withMentionNames("What do you think <@orm_gone>?", [])).toBe(
      "What do you think @Deleted user?",
    );
  });
});
