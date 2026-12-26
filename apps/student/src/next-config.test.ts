import { describe, expect, it } from "vitest";

import { SECURITY_HEADERS } from "../../../tools/next/security-headers";
import nextConfig from "../next.config";

describe("the headers of the student app", () => {
  it("are the shared security headers, on every page", async () => {
    expect(await nextConfig.headers?.()).toEqual([
      { source: "/:path*", headers: SECURITY_HEADERS },
    ]);
  });

  it("keep other sites from showing the app in a frame", () => {
    expect(SECURITY_HEADERS).toContainEqual({ key: "X-Frame-Options", value: "DENY" });
    expect(SECURITY_HEADERS).toContainEqual({
      key: "Content-Security-Policy",
      value: "frame-ancestors 'none'",
    });
  });

  it("do not name the framework", () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });
});
