import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ThemeScript } from "./theme-provider";

describe("ThemeScript", () => {
  it("renders the blocking theme script on the server", () => {
    const html = renderToString(<ThemeScript />);
    expect(html).toContain("<script>");
    expect(html).toContain('localStorage.getItem("theme")');
  });
});
