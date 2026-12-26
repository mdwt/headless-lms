import { beforeEach, describe, expect, it, vi } from "vitest";

const read = vi.hoisted(() => vi.fn());

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {} }));
vi.mock("./server-call", () => ({ authHeaders: async () => ({ headers: {} }) }));
vi.mock("@headless-lms/sdk", () => ({
  Access: {},
  Content: { getCourse: read, listModules: read, listActivities: read, getDownload: read },
  Organizations: {},
  Progress: {},
}));

import { memberApi } from "./server";
import { ApiError } from "./shared";

const id = "a".repeat(101);

beforeEach(() => {
  read.mockReset();
});

describe.each([
  ["getCourse", () => memberApi.getCourse(id)],
  ["listModules", () => memberApi.listModules(id)],
  ["listActivities", () => memberApi.listActivities(id)],
  ["getDownload", () => memberApi.getDownload(id)],
])("%s", (_, call) => {
  it.each([404, 400])("gives null when the API answers %i for the id", async (status) => {
    read.mockRejectedValue(new ApiError(status, "No"));
    expect(await call()).toBeNull();
  });

  it("throws any other failure", async () => {
    const error = new ApiError(500, "Internal error");
    read.mockRejectedValue(error);
    await expect(call()).rejects.toBe(error);
  });
});
