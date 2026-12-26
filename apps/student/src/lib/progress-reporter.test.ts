import { beforeEach, describe, expect, it, vi } from "vitest";

const reportProgress = vi.hoisted(() => vi.fn());
vi.mock("@headless-lms/sdk", () => ({ Progress: { reportProgress } }));

import { ApiError } from "./api/shared";
import { progressReporter } from "./progress-reporter";

beforeEach(() => {
  reportProgress.mockReset();
});

describe("completed", () => {
  it("claims the lesson done and gives the server's decision", async () => {
    reportProgress.mockResolvedValue({ status: "in-progress" });
    expect(await progressReporter({ activity: "act_1" }).completed()).toBe("in-progress");
    expect(reportProgress).toHaveBeenCalledWith({
      activity: "act_1",
      reports: [{ completed: true }],
    });
  });

  it.each([
    ["refused", new ApiError(403, "No")],
    ["refused", new ApiError(404, "No")],
    ["failed", new ApiError(500, "Internal error")],
    ["failed", new TypeError("Failed to fetch")],
  ])("gives %s for %o", async (answer, error) => {
    reportProgress.mockRejectedValue(error);
    expect(await progressReporter({ activity: "act_1" }).completed()).toBe(answer);
  });
});

it("reports what was watched without throwing", async () => {
  reportProgress.mockRejectedValue(new ApiError(500, "Internal error"));
  expect(await progressReporter({ activity: "act_1" }).report([])).toBeNull();
});
