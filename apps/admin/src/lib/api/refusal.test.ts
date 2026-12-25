import { describe, expect, it } from "vitest";

import { ApiError } from "./http";
import { isRefusal, refusable, refusableValue } from "./refusal";

describe("refusableValue", () => {
  it("returns a 4xx error as a refusal with its message and code", async () => {
    const result = await refusableValue(async () => {
      throw new ApiError(409, "This already exists", undefined, [], "conflict");
    });
    expect(result).toEqual({ refused: "This already exists", status: 409, code: "conflict" });
    expect(isRefusal(result)).toBe(true);
  });

  it("returns the value on success", async () => {
    const result = await refusableValue(async () => ({ id: "c1" }));
    expect(result).toEqual({ id: "c1" });
    expect(isRefusal(result)).toBe(false);
  });

  it("rethrows an error without an HTTP status", async () => {
    const failure = new TypeError("fetch failed");
    await expect(
      refusableValue(async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
  });

  it("returns a 5xx error as a refusal", async () => {
    await expect(
      refusableValue(async () => {
        throw new ApiError(500, "Internal error");
      }),
    ).resolves.toEqual({ refused: "Internal error", status: 500 });
  });
});

describe("refusable", () => {
  it("returns null on success", async () => {
    expect(await refusable(async () => {})).toBeNull();
  });
});

describe("isRefusal", () => {
  it("does not take a string or null for a refusal", () => {
    expect(isRefusal("secret")).toBe(false);
    expect(isRefusal(null)).toBe(false);
  });
});
