import { describe, expect, it, vi } from "vitest";
import { authLog } from "./auth-log.js";

function capture() {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

describe("authLog", () => {
  it("logs a request the auth provider refused with a 4xx at info, not error", () => {
    const logger = capture();
    const refused = Object.assign(new Error("Invalid API key."), { statusCode: 401 });

    authLog(logger)("error", "Failed to validate API key:", refused);

    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith("Failed to validate API key:", { err: refused });
  });

  it("logs an invalid origin at warn", () => {
    const logger = capture();

    authLog(logger)("error", "Invalid origin");

    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith("Invalid origin", undefined);
  });

  it("keeps a server failure and a plain message at their own level", () => {
    const logger = capture();
    const broken = Object.assign(new Error("db down"), { statusCode: 500 });

    authLog(logger)("error", "Failed to read the session", broken);
    authLog(logger)("warn", "Rate limit reached", "ip", "1.2.3.4");

    expect(logger.error).toHaveBeenCalledWith("Failed to read the session", { err: broken });
    expect(logger.warn).toHaveBeenCalledWith("Rate limit reached", { details: ["ip", "1.2.3.4"] });
  });
});
