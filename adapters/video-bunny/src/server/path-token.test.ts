import { expect, it } from "vitest";
import { signPath } from "./path-token.js";

it("signs Bunny's own published example of a directory token", () => {
  expect(signPath("SecurityKey", "/abc", 1598024587)).toBe(
    "HS256-uVZvT3SbEoVKYJyDJgbcsDmSFf73cv-uNUVaJiKWpbQ",
  );
});
