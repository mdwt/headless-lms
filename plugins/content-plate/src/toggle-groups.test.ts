import type { Descendant } from "platejs";
import { describe, expect, it } from "vitest";

import { TOGGLE_GROUP, withToggleGroups } from "./toggle-groups";

const p = (text: string, indent?: number) => ({
  type: "p",
  ...(indent !== undefined && { indent }),
  children: [{ text }],
});
const toggle = (text: string, indent?: number) => ({ ...p(text, indent), type: "toggle" });
const item = (text: string, indent: number) => ({ ...p(text, indent), listStyleType: "disc" });
const group = (...children: Descendant[]) => ({ type: TOGGLE_GROUP, children });

describe("withToggleGroups", () => {
  it("leaves content without a toggle as it is", () => {
    const nodes = [p("a"), p("b", 1), p("c")];

    expect(withToggleGroups(nodes)).toEqual(nodes);
  });

  it("groups a toggle with the blocks after it at a deeper indent", () => {
    expect(
      withToggleGroups([p("before"), toggle("t"), p("in", 1), p("deeper", 2), p("after")]),
    ).toEqual([p("before"), group(toggle("t"), p("in", 1), p("deeper", 2)), p("after")]);
  });

  it("nests the group of a toggle inside a toggle", () => {
    expect(
      withToggleGroups([
        toggle("outer"),
        toggle("inner", 1),
        p("in inner", 2),
        p("in outer", 1),
        toggle("next"),
      ]),
    ).toEqual([
      group(toggle("outer"), group(toggle("inner", 1), p("in inner", 2)), p("in outer", 1)),
      group(toggle("next")),
    ]);
  });

  it("counts the first indent of a list as the list's own, as the editor does", () => {
    expect(withToggleGroups([toggle("t"), item("in", 2), item("after", 1)])).toEqual([
      group(toggle("t"), item("in", 2)),
      item("after", 1),
    ]);
  });

  it("groups the toggles inside a column", () => {
    const column = (...children: Descendant[]) => ({ type: "column", children });

    expect(withToggleGroups([column(toggle("t"), p("in", 1), p("after"))])).toEqual([
      column(group(toggle("t"), p("in", 1)), p("after")),
    ]);
  });
});
