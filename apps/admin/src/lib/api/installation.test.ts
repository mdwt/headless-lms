import { beforeEach, describe, expect, it, vi } from "vitest";

const getInstallation = vi.hoisted(() => vi.fn());

vi.mock("server-only", () => ({}));
vi.mock("./server-call", () => ({}));
vi.mock("@headless-lms/sdk", () => ({ Installation: { getInstallation } }));

import { isSignUpDisabled } from "./installation";

beforeEach(() => {
  getInstallation.mockReset();
});

describe("isSignUpDisabled", () => {
  it.each([true, false])("answers what the API says: %s", async (signUpDisabled) => {
    getInstallation.mockResolvedValue({ signUpDisabled });
    expect(await isSignUpDisabled()).toBe(signUpDisabled);
  });

  it("offers sign-up when the API does not answer, which refuses it there if it is disabled", async () => {
    getInstallation.mockRejectedValue(new Error("unreachable"));
    expect(await isSignUpDisabled()).toBe(false);
  });
});
