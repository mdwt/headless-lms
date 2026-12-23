import { beforeEach, describe, expect, it, vi } from "vitest";

const listAssets = vi.hoisted(() => vi.fn());

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@headless-lms/sdk", () => ({ Assets: { listAssets } }));
vi.mock("@/lib/api/refusal", () => ({ refusableValue: (read: () => unknown) => read() }));
vi.mock("@/lib/api/server-call", () => ({ authHeaders: async () => ({ headers: {} }) }));
vi.mock("@/lib/api/shared", () => import("../../../lib/api/shared"));

const { listAssetsAction } = await import("./actions");

beforeEach(() => {
  listAssets.mockReset().mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 20 });
});

describe("listAssetsAction", () => {
  it("asks the API for the files that can be saved and are delivered as a file", async () => {
    await listAssetsAction(
      { page: 2, pageSize: 20 },
      { contentId: "crs_1", downloadable: true, delivery: "file" },
    );

    expect(listAssets.mock.calls).toEqual([
      [
        { page: 2, pageSize: 20, contentId: "crs_1", downloadable: true, delivery: "file" },
        { headers: {} },
      ],
    ]);
  });

  it("asks for a kind and no other filter when it is given none", async () => {
    await listAssetsAction({ page: 1, pageSize: 20, filters: { kind: ["video"] } });

    expect(listAssets.mock.calls).toEqual([
      [{ page: 1, pageSize: 20, kind: "video" }, { headers: {} }],
    ]);
  });
});
