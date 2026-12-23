import { beforeEach, describe, expect, it, vi } from "vitest";

const { confirmAsset, getAsset, revalidatePath } = vi.hoisted(() => ({
  confirmAsset: vi.fn(),
  getAsset: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ toString: () => "better-auth.session_token=abc" }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  unstable_rethrow: () => undefined,
}));
vi.mock("@headless-lms/sdk", () => ({
  Assets: { confirmAsset, getAsset },
  configureSdk: vi.fn(),
}));

vi.mock("@/lib/api/refusal", () => import("../../../lib/api/refusal"));
vi.mock("@/lib/api/server-call", () => import("../../../lib/api/server-call"));
vi.mock("@/lib/api/shared", () => import("../../../lib/api/shared"));

import type { Asset } from "@/lib/api/types";

import { UNREACHABLE } from "../../../lib/api/refusal";

import { confirmAssetAction, getAssetAction } from "./actions";
import { waitForVideo, type UploadFlowDeps } from "./upload-flow";

const asset = (status: Asset["status"]) => ({ id: "ast_1", host: "mux", status }) as Asset;

let sessionAnswers: (number | "lost")[];

beforeEach(() => {
  vi.clearAllMocks();
  sessionAnswers = [];
  vi.stubGlobal("fetch", async (url: string) => {
    if (!url.endsWith("/get-session")) return Response.json([]);
    const next = sessionAnswers.shift();
    if (next === "lost") throw new TypeError("fetch failed");
    return next
      ? new Response(null, { status: next })
      : Response.json({ user: { id: "usr_1" }, session: {} });
  });
});

describe("a session check that is not answered", () => {
  it.each([502, 429])("comes back from confirm and read as a call lost to a %i", async (status) => {
    sessionAnswers = [status, status];
    expect(await confirmAssetAction("ast_1")).toEqual({ refused: UNREACHABLE, status });
    expect(await getAssetAction("ast_1")).toEqual({ refused: UNREACHABLE, status });
    expect(confirmAsset).not.toHaveBeenCalled();
    expect(getAsset).not.toHaveBeenCalled();
  });

  it("does not end the wait for a video", async () => {
    confirmAsset.mockResolvedValue(asset("processing"));
    getAsset.mockResolvedValue(asset("ready"));
    const deps = {
      confirm: confirmAssetAction,
      read: getAssetAction,
      sleep: async () => undefined,
    } as unknown as UploadFlowDeps;

    sessionAnswers = [502, 429, 0, "lost", 502];
    expect(await waitForVideo(asset("pending"), {}, deps)).toEqual(asset("ready"));
    expect(confirmAsset).toHaveBeenCalledTimes(1);
    expect(getAsset).toHaveBeenCalledTimes(1);
  });

  it("sends a signed-out author to the login page", async () => {
    sessionAnswers = [401];
    await expect(confirmAssetAction("ast_1")).rejects.toThrow("redirect /login");
  });
});

describe("confirmAssetAction", () => {
  it("refreshes the library only when the asset is no longer pending", async () => {
    confirmAsset.mockResolvedValue(asset("pending"));
    await confirmAssetAction("ast_1");
    expect(revalidatePath).not.toHaveBeenCalled();

    confirmAsset.mockResolvedValue(asset("processing"));
    await confirmAssetAction("ast_1");
    expect(revalidatePath.mock.calls).toEqual([["/media"]]);
  });
});
