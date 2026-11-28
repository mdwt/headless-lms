import { describe, expect, it } from "vitest";

import { personLines } from "./format";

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
