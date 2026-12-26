import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
}));

import { foundById } from "./found";
import { ApiError } from "./http";

describe("foundById", () => {
  it("gives what the read answers", async () => {
    expect(await foundById(Promise.resolve({ id: "crs_1" }))).toEqual({ id: "crs_1" });
  });

  it.each([404, 400])("shows the not-found page for a %i", async (status) => {
    await expect(foundById(Promise.reject(new ApiError(status, "No")))).rejects.toThrow(
      "not found",
    );
  });

  it.each([
    ["a 403", new ApiError(403, "Forbidden")],
    ["a 500", new ApiError(500, "Internal error")],
    ["an error of the app itself", new TypeError("x is undefined")],
  ])("throws %s as it is", async (_, error) => {
    await expect(foundById(Promise.reject(error))).rejects.toBe(error);
  });
});
