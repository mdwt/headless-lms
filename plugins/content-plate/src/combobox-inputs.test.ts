import { describe, expect, it } from "vitest";

import { withoutComboboxInputs } from "./combobox-inputs";

describe("withoutComboboxInputs", () => {
  it("drops an open slash or emoji input from the stored content, nested ones included", () => {
    expect(
      withoutComboboxInputs([
        {
          type: "p",
          children: [
            { text: "Intro " },
            { type: "slash_input", children: [{ text: "" }] },
            { text: "" },
          ],
        },
        {
          type: "toggle",
          children: [{ type: "p", children: [{ type: "emoji_input", children: [{ text: "" }] }] }],
        },
      ]),
    ).toEqual([
      { type: "p", children: [{ text: "Intro " }, { text: "" }] },
      { type: "toggle", children: [{ type: "p", children: [{ text: "" }] }] },
    ]);
  });

  it("leaves content without inputs as it is", () => {
    const content = [{ type: "h1", children: [{ text: "Heading" }] }];
    expect(withoutComboboxInputs(content)).toEqual(content);
  });
});
